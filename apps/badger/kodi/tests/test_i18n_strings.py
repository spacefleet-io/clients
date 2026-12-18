"""Every text the Kodi add-on shows exists in English, French, Dutch, German and Spanish.

@req UX-I18N-02[badger-kodi]  every string id exists in en_gb, fr_fr, nl_nl, de_de and es_es with the same placeholders, and no text the user sees is written in the code: every one goes through localized(id, english)
@req UX-I18N-03[badger-kodi]  French is accented and has its narrow spaces before ; : ! ?
@req UX-I18N-05[badger-kodi]  Kodi picks the language; the add-on ships one strings.po per app language
@req UX-I18N-06[badger-kodi]  the add-on summary, description and disclaimer exist in all five languages
@req UX-I18N-09[badger-kodi]  German has real umlauts and ß, no ae/oe/ue stand-ins
@regression-proof
@test-id kodi-i18n-strings
"""
import ast
import os
import re
import unittest
import xml.etree.ElementTree as ET

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "plugin.video.spacebadger")
LANG = os.path.join(ROOT, "resources", "language")
LIB = os.path.join(ROOT, "resources", "lib")
LANGS = ("en_gb", "fr_fr", "nl_nl", "de_de", "es_es")
ADDON_LANGS = ("en_GB", "fr_FR", "nl_NL", "de_DE", "es_ES")
NNBSP = "\u202f"

PLACEHOLDER = re.compile(r"%(?:\([a-z_]+\))?[0-9.]*[sd]|\[/?[A-Z]+[^\]]*\]|\\n")
# A literal that reads as words: three letters then a space, or one capitalised word.
WORDS = re.compile(r"[A-Za-z]{3,}.*\s|^[A-Z][a-z]{2,}$")

# Calls whose string arguments never reach the screen (logs, SQL, Kodi built-ins, HTTP headers).
SILENT_CALLS = {"log", "localized", "wipe_everything", "execute", "executemany", "q", "q1", "_rows", "executebuiltin",
                "getCondVisibility", "getInfoLabel", "debug", "info", "warning", "error", "exception", "__init__"}
# Exceptions whose message the add-on shows in a dialog (ok_dialog(str(exc))).
SHOWN_ERRORS = {"PairingError", "ProfileError"}
# Files with no user text, or (stream_slot.py) with the shared five-language table proved by test_stream_slot.py.
SKIP_FILES = {"qrcodegen.py", "x25519.py", "stream_slot.py"}
# Literals that read as words but are never shown, or are brands, by file ("*": any file): HTTP headers, protocol and
# log texts, Kodi window conditions, file names the Kodi scraper reads and internal status texts.
NOT_SHOWN = {
    "*": {"Badger", "Kodi"},
    "api.py": {"Bearer %s", "HTTP %s %s", "Authorization"},
    "compat.py": {"[SpaceBadger] %s"},
    "vendor_loader.py": {"[SpaceBadger] %s\n", "Cryptodome", "unexpected: %s: %s",
                         "no vendored Cryptodome for platform %s in %s", "vendored import failed: %s: %s"},
    "crypto.py": {"Cryptodome", "Cryptodome: %s (%s)", "libcrypto: skipped (forced Cryptodome)"},
    # folder and .nfo names the Kodi scraper reads; Kodi shows its own metadata, not these
    "export.py": {"Untitled", "Season %02d", "Episode %d"},
    "hls.py": {"Range", "bytes %d-%d/%d", "bytes */%d"},
    "metadata.py": {"Authorization"},
    # Kodi window conditions, a key name, and Kodi's own scraper name used only when Kodi cannot tell its own
    "library_setup.py": {"Down", "Local information only",
                         "!Window.IsActive(contentsettings) + !Window.IsActive(yesnodialog)"},
    "chunk_lists.py": {"%s ASC, %s ASC"},
    # system playlist names stored in the library database (they mirror packages/library-db-definition)
    "ops_sql.py": {"Favorites", "Watchlist", " AND ", " AND id NOT IN (%s)", " AND file_id NOT IN (%s)",
                   "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);"},
    "tickets.py": {"no such table", "key_id modulus_hex", 'PrivateToken token="%s"',
                   "RefillResult(%s added=%d dropped=%d held=%d)"},
    "privacypass.py": {"no such table", "key_id modulus_hex", 'PrivateToken token="%s"'},
    "library.py": {"no such table"},
    "syncer.py": {"auth/me 401", "sync 401", "API 426 %s (reason %s)", "unknown library op type %s"},
    "profiles.py": {"profile kept", "profile %s"},
}
SQL_FRAGMENT = re.compile(r"\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|PRAGMA|BEGIN|WITH|REPLACE|EXISTS|"
                          r"\(SELECT|VALUES|id, |media_id = )", re.I)


def read_text(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def po_entries(path):
    text = read_text(path)
    return {int(ctx): (msgid, msgstr) for ctx, msgid, msgstr in re.findall(
        r'msgctxt "#(\d+)"\nmsgid "((?:[^"\\]|\\.)*)"\nmsgstr "((?:[^"\\]|\\.)*)"', text)}


def po_escape(text):
    return text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def addon_files():
    out = [os.path.join(ROOT, f) for f in os.listdir(ROOT) if f.endswith(".py")]
    out += [os.path.join(LIB, f) for f in os.listdir(LIB) if f.endswith(".py") and f not in SKIP_FILES]
    return sorted(out)


def report(title, items):
    print("[kodi-i18n-strings] %s: %d" % (title, len(items)))
    for item in items[:200]:
        print("[kodi-i18n-strings]   %s" % (item,))


class StringsPo(unittest.TestCase):
    def setUp(self):
        self.po = {code: po_entries(os.path.join(LANG, "resource.language.%s" % code, "strings.po")) for code in LANGS}
        self.en = self.po["en_gb"]

    def test_every_id_in_every_language(self):
        problems = []
        for code in LANGS[1:]:
            entries = self.po[code]
            for sid in sorted(set(self.en) - set(entries)):
                problems.append("%s misses #%d %r" % (code, sid, self.en[sid][0][:60]))
            for sid in sorted(set(entries) - set(self.en)):
                problems.append("%s has #%d that en_gb lacks" % (code, sid))
            for sid in sorted(set(entries) & set(self.en)):
                msgid, msgstr = entries[sid]
                if msgid != self.en[sid][0]:
                    problems.append("%s #%d msgid differs from en_gb" % (code, sid))
                if not msgstr:
                    problems.append("%s #%d is empty" % (code, sid))
        report("ids by language %s" % {c: len(e) for c, e in self.po.items()}, problems)
        self.assertEqual(problems, [])

    def test_placeholders_match_english(self):
        problems = []
        for code in LANGS[1:]:
            for sid, (msgid, msgstr) in sorted(self.po[code].items()):
                if msgstr and sorted(PLACEHOLDER.findall(msgstr)) != sorted(PLACEHOLDER.findall(msgid)):
                    problems.append("%s #%d %r vs %r" % (code, sid, msgstr[:60], msgid[:60]))
        report("placeholder mismatches", problems)
        self.assertEqual(problems, [])

    def test_no_translation_left_in_english(self):
        # Words that are truly the same in that language ("*": all four).
        same_word = {"*": {"Audio"}, "fr_fr": {"Actions"}, "es_es": {"No"},
                     "de_de": {"April", "August", "September", "November"}}
        problems = ["%s #%d %r" % (code, sid, msgstr) for code in LANGS[1:]
                    for sid, (msgid, msgstr) in sorted(self.po[code].items())
                    if msgstr == msgid and WORDS.search(PLACEHOLDER.sub("", msgid))
                    and msgid not in same_word["*"] | same_word.get(code, set())]
        report("values identical to English", problems)
        self.assertEqual(problems, [])

    def test_french_narrow_spaces(self):
        problems = []
        for sid, (_, msgstr) in sorted(self.po["fr_fr"].items()):
            for m in re.finditer(r"[;:!?](?=\s|$|\\n)", msgstr):
                if m.start() == 0 or msgstr[m.start() - 1] != NNBSP:
                    problems.append("#%d %r" % (sid, msgstr[max(0, m.start() - 20):m.end()]))
        report("French punctuation without a narrow space", problems)
        self.assertEqual(problems, [])

    def test_german_has_no_umlaut_stand_ins(self):
        stand_in = re.compile(r"\b\w*(?:ae|oe|ue)\w*\b", re.IGNORECASE)
        loanwords = {"queue", "aktuell", "aktuelle", "aktuellen", "manuell", "manuelle", "individuell", "virtuell",
                     "eventuell", "neue", "neuen", "neuer", "neues", "neuere", "neueres", "neueren", "erneuern", "erneuere", "steuern", "teuer",
                     "abenteuer", "true"}
        problems = ["#%d %s" % (sid, word) for sid, (_, msgstr) in sorted(self.po["de_de"].items())
                    for word in stand_in.findall(msgstr) if word.lower() not in loanwords]
        report("German words with an umlaut stand-in", problems)
        self.assertEqual(problems, [])


class AddonXml(unittest.TestCase):
    def test_listing_in_every_language(self):
        tree = ET.parse(os.path.join(ROOT, "addon.xml"))
        meta = tree.find(".//extension[@point='xbmc.addon.metadata']")
        problems = []
        for tag in ("summary", "description", "disclaimer"):
            have = {el.get("lang"): (el.text or "").strip() for el in meta.findall(tag)}
            for lang in ADDON_LANGS:
                if not have.get(lang):
                    problems.append("%s lang=%s missing" % (tag, lang))
                elif lang != "en_GB" and have[lang] == have.get("en_GB"):
                    problems.append("%s lang=%s left in English" % (tag, lang))
        report("addon.xml listing gaps", problems)
        self.assertEqual(problems, [])


class CodeUsesTheStrings(unittest.TestCase):
    def setUp(self):
        self.en = po_entries(os.path.join(LANG, "resource.language.en_gb", "strings.po"))

    def test_every_localized_default_is_the_english_string(self):
        problems, seen = [], 0
        for path in addon_files():
            tree = ast.parse(read_text(path))
            for node in ast.walk(tree):
                pair = None
                if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "localized" and len(node.args) == 2:
                    pair = node.args
                elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Tuple) and len(node.value.elts) == 2:
                    pair = node.value.elts
                if not pair or not all(isinstance(a, ast.Constant) for a in pair):
                    continue
                sid, default = pair[0].value, pair[1].value
                if not (isinstance(sid, int) and 30000 <= sid < 31000 and isinstance(default, str)):
                    continue
                seen += 1
                where = "%s:%d #%d" % (os.path.basename(path), node.lineno, sid)
                if sid not in self.en:
                    problems.append("%s not in en_gb" % where)
                elif self.en[sid][0] != po_escape(default):
                    problems.append("%s default %r != en_gb %r" % (where, default[:50], self.en[sid][0][:50]))
        print("[kodi-i18n-strings] localized calls checked: %d" % seen)
        report("localized defaults out of step with en_gb", problems)
        self.assertGreater(seen, 100)
        self.assertEqual(problems, [])

    def test_xml_string_ids_exist(self):
        ids = set()
        for dirpath, _, names in os.walk(ROOT):
            for name in names:
                if name.endswith(".xml"):
                    text = read_text(os.path.join(dirpath, name))
                    ids |= {int(i) for i in re.findall(r'(?:label|help|heading)="(3\d{4})"', text)}
                    ids |= {int(i) for i in re.findall(r"\$ADDON\[plugin\.video\.spacebadger (\d+)\]", text)}
                    ids |= {int(i) for i in re.findall(r"<(?:label|heading|help)>(3\d{4})</", text)}
        missing = sorted(ids - set(self.en))
        print("[kodi-i18n-strings] xml string ids: %d" % len(ids))
        report("xml string ids missing from en_gb", missing)
        self.assertTrue(ids)
        self.assertEqual(missing, [])

    def test_no_user_text_written_in_the_code(self):
        found = []
        for path in addon_files():
            tree = ast.parse(read_text(path))
            parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
            for node in ast.walk(tree):
                if not (isinstance(node, ast.Constant) and isinstance(node.value, str)
                        and WORDS.search(PLACEHOLDER.sub("", node.value))):
                    continue
                # `NAME = (30160, "English")`: a strings.po id with its English default, checked against en_gb above
                pair = parents.get(node)
                if (isinstance(pair, ast.Tuple) and len(pair.elts) == 2 and isinstance(parents.get(pair), ast.Assign)
                        and isinstance(pair.elts[0], ast.Constant) and isinstance(pair.elts[0].value, int)):
                    continue
                text = node.value
                allowed = NOT_SHOWN["*"] | NOT_SHOWN.get(os.path.basename(path), set())
                if text in allowed or isinstance(parents.get(node), ast.Expr) or "<" in text:
                    continue
                # SQL, Kodi window conditions, the ISO language-code table in tracks.py
                if SQL_FRAGMENT.match(text) or "Window.IsActive" in text or text.startswith("en=eng "):
                    continue
                silent, up = False, node
                while up in parents:
                    up = parents[up]
                    if isinstance(up, ast.Call):
                        name = getattr(up.func, "attr", None) or getattr(up.func, "id", "")
                        if name in SILENT_CALLS or (name.endswith(("Error", "Exception")) and name not in SHOWN_ERRORS):
                            silent = True
                            break
                    if isinstance(up, (ast.FunctionDef, ast.ClassDef)):
                        break
                if not silent:
                    found.append("%s:%d %r" % (os.path.basename(path), node.lineno, text[:80]))
        report("user text written in the code", found)
        self.assertEqual(found, [])


if __name__ == "__main__":
    unittest.main()
