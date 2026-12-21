import frappe


def execute():
	"""Keep existing choices and leave the new email feature off when unset."""
	existing = frappe.db.sql(
		"SELECT value FROM tabSingles WHERE doctype=%s AND field=%s",
		("FCRM Settings", "enable_morning_digest"),
	)
	if not existing:
		frappe.db.set_single_value("FCRM Settings", "enable_morning_digest", 0)
