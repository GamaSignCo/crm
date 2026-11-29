"""Sales-team access to colleagues' CRM records is explicit and role-scoped."""

import unittest
from unittest.mock import MagicMock, patch

import frappe

from crm.permissions import org_hierarchy


class TestSalesCollaboration(unittest.TestCase):
	def test_site_without_the_setting_keeps_existing_visibility(self):
		with (
			patch.object(org_hierarchy.frappe, "get_meta") as meta,
			patch.object(org_hierarchy.frappe.db, "get_single_value") as get_value,
		):
			meta.return_value.has_field.return_value = False
			self.assertFalse(org_hierarchy.sales_team_shares_records())
		get_value.assert_not_called()

	def test_enabled_setting_allows_sales_user_list_read_and_write(self):
		doc = frappe._dict(name="ANOTHER-SALESPERSON-RECORD")
		with (
			patch.object(org_hierarchy, "sales_team_shares_records", return_value=True),
			patch.object(org_hierarchy.frappe, "get_roles", return_value=["Sales User"]),
		):
			self.assertEqual(org_hierarchy.get_lead_permission_query_conditions("rep@example.com"), "")
			self.assertEqual(org_hierarchy.get_deal_permission_query_conditions("rep@example.com"), "")
			for check in (org_hierarchy.has_lead_permission, org_hierarchy.has_deal_permission):
				self.assertTrue(check(doc, "read", "rep@example.com"))
				self.assertTrue(check(doc, "write", "rep@example.com"))

	def test_disabled_setting_keeps_hierarchy_filter(self):
		with (
			patch.object(org_hierarchy, "sales_team_shares_records", return_value=False),
			patch.object(org_hierarchy, "hierarchy_enabled", return_value=False),
			patch.object(org_hierarchy.frappe, "get_roles", return_value=["Sales User"]),
		):
			self.assertTrue(org_hierarchy.get_lead_permission_query_conditions("rep@example.com"))

	def test_team_sharing_does_not_bypass_other_permission_checks(self):
		doc = frappe._dict(name="ANOTHER-SALESPERSON-RECORD")
		with (
			patch.object(org_hierarchy, "sales_team_shares_records", return_value=True),
			patch.object(org_hierarchy.frappe, "get_roles", return_value=["Sales User"]),
			patch.object(org_hierarchy, "hierarchy_enabled", return_value=False),
			patch.object(org_hierarchy, "_permission_query_conditions") as conditions,
			patch.object(org_hierarchy.frappe, "qb", new=MagicMock()) as qb,
		):
			query = qb.from_.return_value.select.return_value
			query.where.return_value.where.return_value.limit.return_value.run.return_value = []
			for permission in ("print", "email", "delete"):
				self.assertFalse(org_hierarchy.has_deal_permission(doc, permission, "rep@example.com"))
				self.assertFalse(org_hierarchy.has_lead_permission(doc, permission, "rep@example.com"))
			self.assertEqual(conditions.call_count, 6)

	def test_team_sharing_does_not_bypass_a_non_sales_users_filter(self):
		with (
			patch.object(org_hierarchy, "sales_team_shares_records", return_value=True),
			patch.object(org_hierarchy.frappe, "get_roles", return_value=["Employee"]),
			patch.object(
				org_hierarchy, "_permission_query_conditions", return_value="restricted"
			) as conditions,
		):
			self.assertEqual(
				org_hierarchy.permission_query_conditions("outsider@example.com", "CRM Deal"), "restricted"
			)
			conditions.assert_called_once_with("outsider@example.com", "CRM Deal")
