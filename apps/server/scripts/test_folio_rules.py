"""Offline checks for the two switches, without model or database access."""
import unittest
import os
from unittest.mock import patch
from agent.folio import genre_instructions, working_instructions

class PromptSwitchTests(unittest.TestCase):
    def test_off_preserves_original(self):
        with patch.dict(os.environ, {"FOLIO_FREE_WRITING": "0"}):
            for en in (False,True):
                self.assertEqual(working_instructions("original",en),"original")
                self.assertEqual(genre_instructions("genre","novel"),"genre")

    def test_free_prose_but_keep_script_and_file_contracts(self):
        with patch.dict(os.environ, {"FOLIO_FREE_WRITING": "1"}):
            for en in (False,True):
                for kind in ("novel","short"):
                    self.assertEqual(genre_instructions("genre",kind),"")
                self.assertEqual(genre_instructions("script rules","screenplay"),"script rules")
                self.assertIn("write_chapter",working_instructions("original",en))
                self.assertNotIn("original",working_instructions("original",en))

if __name__=="__main__":
    unittest.main()
