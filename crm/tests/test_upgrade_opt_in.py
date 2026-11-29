"""A CRM upgrade must preserve role assignments and email choices."""

import json
import sqlite3
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe

from crm.patches.v1_0 import enable_morning_digest, give_sales_users_flow_role


class TestUpgradeOptIn(TestCase):
	def test_missing_digest_setting_is_initialized_off(self):
		with (
			patch.object(frappe.db, "sql", return_value=[]) as sql,
			patch.object(frappe.db, "set_single_value") as set_value,
		):
			enable_morning_digest.execute()
		sql.assert_called_once_with(
			"SELECT value FROM tabSingles WHERE doctype=%s AND field=%s",
			("FCRM Settings", "enable_morning_digest"),
		)
		set_value.assert_called_once_with("FCRM Settings", "enable_morning_digest", 0)

	def test_existing_digest_values_are_never_rewritten(self):
		for value in ("0", "1", "", None):
			with (
				self.subTest(value=value),
				patch.object(frappe.db, "sql", return_value=[(value,)]),
				patch.object(frappe.db, "set_single_value") as set_value,
			):
				enable_morning_digest.execute()
				set_value.assert_not_called()

	def test_digest_read_failure_is_not_treated_as_a_missing_setting(self):
		with (
			patch.object(frappe.db, "sql", side_effect=RuntimeError("database unavailable")),
			patch.object(frappe.db, "set_single_value") as set_value,
		):
			with self.assertRaisesRegex(RuntimeError, "database unavailable"):
				enable_morning_digest.execute()
			set_value.assert_not_called()

	def test_schema_default_keeps_digest_off(self):
		settings = Path(__file__).parents[1] / "fcrm/doctype/fcrm_settings/fcrm_settings.json"
		fields = json.loads(settings.read_text())["fields"]
		digest = next(field for field in fields if field["fieldname"] == "enable_morning_digest")
		self.assertEqual(str(digest["default"]), "0")

	def test_role_patch_has_no_database_or_user_side_effects(self):
		user = Mock(roles=[])
		user.get.return_value = None
		with (
			patch.object(frappe, "db", new=Mock()) as db,
			patch.object(frappe, "get_doc", return_value=user) as get_doc,
			patch.object(frappe, "get_all") as get_all,
			patch.object(frappe, "get_roles") as get_roles,
			patch.object(frappe, "enqueue") as enqueue,
			patch.object(frappe, "sendmail") as sendmail,
			patch.object(
				give_sales_users_flow_role,
				"sales_users",
				return_value=["one@upgrade.invalid", "two@upgrade.invalid", "three@upgrade.invalid"],
				create=True,
			) as sales_users,
		):
			give_sales_users_flow_role.execute()
			give_sales_users_flow_role.execute()
		self.assertEqual(db.mock_calls, [])
		for method in (get_doc, get_all, get_roles, enqueue, sendmail, sales_users, user.add_roles):
			method.assert_not_called()

	def test_digest_patch_does_not_schedule_or_send_mail(self):
		with (
			patch.object(frappe.db, "sql", return_value=[]),
			patch.object(frappe.db, "set_single_value"),
			patch.object(frappe, "enqueue") as enqueue,
			patch.object(frappe, "sendmail") as sendmail,
		):
			enable_morning_digest.execute()
		enqueue.assert_not_called()
		sendmail.assert_not_called()

	def test_joining_crm_does_not_infer_flow_access(self):
		from crm.api.user import add_flow_role_on_joining

		for roles in ([], [frappe._dict(role="Sales User")], [frappe._dict(role="Flow User")]):
			with self.subTest(roles=roles):
				user = Mock(roles=roles)
				with patch.object(frappe, "db", new=Mock()) as db:
					add_flow_role_on_joining(user)
				user.append_roles.assert_not_called()
				self.assertEqual(db.mock_calls, [])


class TestDigestPatchWithSqlite(TestCase):
	"""Execute patch SQL on synthetic rows, not on a Frappe or production database."""

	def test_repeated_patch_preserves_unset_disabled_enabled_and_unrelated_rows(self):
		for present, value in ((False, None), (True, "0"), (True, "1"), (True, ""), (True, None)):
			with self.subTest(present=present, value=value):
				self.check_patch(present, value)

	def check_patch(self, present, value):
		connection = sqlite3.connect(":memory:")
		self.addCleanup(connection.close)
		connection.execute("CREATE TABLE tabSingles (doctype TEXT, field TEXT, value TEXT)")
		connection.execute("INSERT INTO tabSingles VALUES ('Other Settings', 'sentinel', 'unchanged')")
		if present:
			connection.execute(
				"INSERT INTO tabSingles VALUES (?, ?, ?)",
				("FCRM Settings", "enable_morning_digest", value),
			)
		writes = []

		def sql(query, params):
			return connection.execute(query.replace("%s", "?"), params).fetchall()

		def set_single_value(doctype, field, setting):
			writes.append((doctype, field, setting))
			connection.execute(
				"DELETE FROM tabSingles WHERE doctype=? AND field=?", (doctype, field)
			)
			connection.execute(
				"INSERT INTO tabSingles VALUES (?, ?, ?)", (doctype, field, str(setting))
			)

		with (
			patch.object(frappe.db, "sql", side_effect=sql),
			patch.object(frappe.db, "set_single_value", side_effect=set_single_value),
		):
			enable_morning_digest.execute()
			before_repeat = connection.execute("SELECT * FROM tabSingles ORDER BY doctype, field").fetchall()
			enable_morning_digest.execute()
		self.assertEqual(
			connection.execute("SELECT * FROM tabSingles ORDER BY doctype, field").fetchall(), before_repeat
		)
		self.assertEqual(
			connection.execute(
				"SELECT value FROM tabSingles WHERE doctype='FCRM Settings'"
			).fetchall(),
			[(value if present else "0",)],
		)
		self.assertEqual(writes, [] if present else [("FCRM Settings", "enable_morning_digest", 0)])
		self.assertIn(("Other Settings", "sentinel", "unchanged"), before_repeat)


class TestDigestSchedulerOptIn(TestCase):
	def test_disabled_digest_returns_before_sender_lookup_or_queueing(self):
		from crm.api import digest

		with (
			patch.object(frappe.db, "get_single_value", return_value=0),
			patch.object(digest, "has_outgoing_email_account") as sender,
			patch.object(frappe, "enqueue") as enqueue,
			patch.object(frappe, "sendmail") as sendmail,
		):
			digest.send_morning_digests()
		sender.assert_not_called()
		enqueue.assert_not_called()
		sendmail.assert_not_called()

	def test_explicitly_enabled_digest_still_queues_the_existing_job(self):
		from crm.api import digest

		users = ["opted-in@upgrade.invalid"]
		with (
			patch.object(frappe, "flags", new=frappe._dict(in_test=False)),
			patch.object(frappe.db, "get_single_value", return_value=1),
			patch.object(digest, "has_outgoing_email_account", return_value=True),
			patch.object(digest, "sales_users", return_value=users),
			patch.object(frappe, "enqueue") as enqueue,
			patch.object(frappe, "sendmail") as sendmail,
		):
			digest.send_morning_digests()
		enqueue.assert_called_once_with(digest.send_digests, queue="long", users=users, now=False)
		sendmail.assert_not_called()
