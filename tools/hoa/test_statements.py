import unittest
from statements import candidate

class StatementHeaders(unittest.TestCase):
    def test_reports(self):
        title = "Barrier Dunes Homeowners Assoc., Inc.\nStatement of Revenues and Expenses"
        self.assertTrue(candidate(title))
        self.assertTrue(candidate(title + ' -Actual to Budget YTD'))
        for item in ['Index', 'Aging', 'Journal', 'Routing', 'Deposit Detail',
                     '123456789', 'Bank Statement', 'Account Number', 'cash receipts']:
            with self.subTest(item=item):
                self.assertFalse(candidate(title+' '+item))
        self.assertFalse(candidate("Statement of Revenues and Expenses"))
        self.assertFalse(candidate("Barrier Dunes Homeowners Assoc. Balance Sheet"))
