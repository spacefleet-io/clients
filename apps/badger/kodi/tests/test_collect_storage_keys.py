"""MPV-PREV-02 (no @req tag: badger-kodi is not in that rule's applies): deleting a whole video from Kodi releases
its seek-bar preview sheets with its other objects, like the desktop's LibraryDb delete walk.

LibraryStore.collect_storage_keys(media_id) lists every storage key the media owns; it must include each
`sheets[].objectKey` of its formats' `preview_sheets`, and still work on a library that predates the column.
Each test prints phase markers prefixed with its id.
"""
import json
import shutil
import sqlite3
import tempfile
import unittest

import _path  # noqa: F401
import library

TEST_ID = "KODI-COLLECT-STORAGE-KEYS-001"


def phase(msg, *args):
    print("[%s] %s" % (TEST_ID, msg % args if args else msg))


PREVIEWS = {
    "version": 1, "intervalSeconds": 5, "pictureWidth": 160, "pictureHeight": 90, "columns": 10, "rows": 10,
    "pictureCount": 101,
    "sheets": [
        {"objectKey": "media/p/previews/sheet-000", "sizeBytes": 61000, "firstPicture": 0, "pictureCount": 100},
        {"objectKey": "media/p/previews/sheet-001", "sizeBytes": 900, "firstPicture": 100, "pictureCount": 1},
    ],
}


def schema(with_previews):
    return (
        "CREATE TABLE media_formats (id TEXT PRIMARY KEY, media_id TEXT, init_key TEXT%s)"
        % (", preview_sheets TEXT" if with_previews else ""),
        "CREATE TABLE media_format_chunks (id TEXT PRIMARY KEY, format_id TEXT, chunk_key TEXT)",
        "CREATE TABLE media_audio_tracks (id TEXT PRIMARY KEY, media_id TEXT, init_key TEXT)",
        "CREATE TABLE media_audio_chunks (id TEXT PRIMARY KEY, track_id TEXT, chunk_key TEXT)",
        "CREATE TABLE media_subtitles (id TEXT PRIMARY KEY, media_id TEXT, object_key TEXT)",
    )


class CollectStorageKeysTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="sb-collect-keys-")
        self.store = library.LibraryStore(self.dir)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def build(self, with_previews):
        conn = sqlite3.connect(self.store.db_path)
        for sql in schema(with_previews):
            conn.execute(sql)
        if with_previews:
            conn.execute("INSERT INTO media_formats VALUES ('src', 'm1', 'media/p/v/init', ?)", (json.dumps(PREVIEWS),))
            conn.execute("INSERT INTO media_formats VALUES ('low', 'm1', 'media/p/f/init', NULL)")
            conn.execute("INSERT INTO media_formats VALUES ('bad', 'm1', 'media/p/b/init', 'not json')")
            conn.execute("INSERT INTO media_formats VALUES ('other', 'm2', 'media/q/v/init', ?)",
                         (json.dumps({"sheets": [{"objectKey": "media/q/previews/sheet-000"}]}),))
        else:
            conn.execute("INSERT INTO media_formats VALUES ('src', 'm1', 'media/p/v/init')")
        conn.execute("INSERT INTO media_format_chunks VALUES ('c1', 'src', 'media/p/v/c0')")
        conn.commit()
        conn.close()

    def test_a_whole_video_delete_lists_its_preview_sheets(self):
        self.build(with_previews=True)
        keys = self.store.collect_storage_keys("m1")
        phase("keys=%s", keys)
        self.assertIn("media/p/previews/sheet-000", keys)
        self.assertIn("media/p/previews/sheet-001", keys)
        self.assertIn("media/p/v/init", keys)
        self.assertIn("media/p/v/c0", keys)
        self.assertNotIn("media/q/previews/sheet-000", keys)
        self.assertEqual(len(keys), len(set(keys)))

    def test_a_library_without_the_preview_column_still_lists_the_rest(self):
        self.build(with_previews=False)
        keys = self.store.collect_storage_keys("m1")
        phase("legacy keys=%s", keys)
        self.assertEqual(sorted(keys), ["media/p/v/c0", "media/p/v/init"])


def sets_value(poster):
    return json.dumps({"v": 2, "sets": {"fr": {"title": "Alien, le huitième passager", "posterPath": poster, "backdropPath": None}},
                       "fetchedAt": "2026-12-09T00:00:00.000Z"})


class EveryPieceOfATitleTest(unittest.TestCase):
    """@req STOR-PLACE-10[badger-kodi] @bugfix @regression-proof

    Why this exists: a title deleted from Kodi left its pictures, its cut subtitles and its title settings' pictures in
    storage, still counted in the user's plan (#7547)."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="sb-collect-all-")
        self.store = library.LibraryStore(self.dir)
        conn = sqlite3.connect(self.store.db_path)
        for sql in schema(True):
            conn.execute(sql)
        for sql in (
            "ALTER TABLE media_subtitles ADD COLUMN pieces TEXT",
            "CREATE TABLE media_items (id TEXT PRIMARY KEY, poster_path TEXT, backdrop_path TEXT)",
            "CREATE TABLE media_seasons (id TEXT PRIMARY KEY, media_id TEXT, poster_path TEXT)",
            "CREATE TABLE media_episodes (id TEXT PRIMARY KEY, media_id TEXT, still_path TEXT)",
            "CREATE TABLE people (id TEXT PRIMARY KEY, profile_path TEXT)",
            "CREATE TABLE media_roles (id TEXT PRIMARY KEY, media_id TEXT, person_id TEXT)",
            "CREATE TABLE media_crew (id TEXT PRIMARY KEY, media_id TEXT, person_id TEXT)",
            "CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)",
        ):
            conn.execute(sql)
        conn.execute("INSERT INTO media_formats VALUES ('src', 'm1', 'media/p/v/init', NULL)")
        conn.execute("INSERT INTO media_subtitles VALUES ('s1', 'm1', 'subs/en.vtt', ?)", (json.dumps(
            {"version": 1, "pieceSeconds": 300, "sourceKey": "subs/en.vtt", "format": "srt", "pieces": [
                {"index": 0, "objectKey": "subs/en.p0", "sizeBytes": 900},
                {"index": 1, "objectKey": "subs/en.p1", "sizeBytes": None}]}),))
        conn.execute("INSERT INTO media_items VALUES ('m1', 'asset:image/jpeg::assets/poster.txt', '/catalog-backdrop.jpg')")
        conn.execute("INSERT INTO media_items VALUES ('m2', 'asset:image/jpeg::assets/other-poster.txt', NULL)")
        conn.execute("INSERT INTO media_seasons VALUES ('se1', 'm1', 'assets/season.txt')")
        conn.execute("INSERT INTO media_episodes VALUES ('ep1', 'm1', 'asset:image/jpeg::assets/still.txt')")
        for pid in ("only-cast", "only-crew", "in-other-cast", "in-other-crew"):
            conn.execute("INSERT INTO people VALUES (?, ?)", (pid, "asset:image/jpeg::assets/%s.txt" % pid))
        conn.executemany("INSERT INTO media_roles VALUES (?, ?, ?)",
                         [("r1", "m1", "only-cast"), ("r2", "m1", "in-other-cast"), ("r3", "m2", "in-other-cast"),
                          ("r4", "m1", "in-other-crew")])
        conn.executemany("INSERT INTO media_crew VALUES (?, ?, ?)", [("c1", "m1", "only-crew"), ("c2", "m2", "in-other-crew")])
        conn.executemany("INSERT INTO app_settings VALUES (?, ?, '')", [
            ("title_sets_v2:m1", sets_value("asset:image/jpeg::assets/fr.txt")),
            ("title_edit_v2:m1", json.dumps({"v": 2, "title": None, "posterPath": None, "backdropPath": "assets/picked.txt"})),
            ("title_variants_v1:m1", json.dumps({"v": 1, "rowLanguage": "fr", "rowTitle": "Alien", "original": {
                "language": "en", "title": "Alien", "posterPath": "https://image.example/x.jpg", "backdropPath": "assets/orig.txt"}})),
            ("title_sets_v2:m2", sets_value("asset:image/jpeg::assets/other-fr.txt")),
        ])
        conn.commit()
        conn.close()

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_pictures_subtitle_pieces_and_title_settings_are_listed(self):
        keys = self.store.collect_storage_keys("m1")
        phase("all keys=%s", sorted(keys))
        self.assertEqual(sorted(keys), sorted([
            "media/p/v/init", "subs/en.vtt", "subs/en.p0", "subs/en.p1", "assets/poster.txt", "assets/season.txt",
            "assets/still.txt", "assets/only-cast.txt", "assets/only-crew.txt", "assets/fr.txt", "assets/picked.txt",
            "assets/orig.txt"]))

    def test_the_title_settings_to_clear_are_the_ones_holding_a_value(self):
        conn = sqlite3.connect(self.store.db_path)
        conn.execute("UPDATE app_settings SET value = '' WHERE key = 'title_edit_v2:m1'")
        conn.commit()
        conn.close()
        keys = self.store.title_settings_to_clear("m1")
        phase("settings to clear=%s", keys)
        self.assertEqual(sorted(keys), ["title_sets_v2:m1", "title_variants_v1:m1"])

    def test_an_unreadable_setting_names_nothing(self):
        conn = sqlite3.connect(self.store.db_path)
        conn.execute("UPDATE app_settings SET value = 'not json' WHERE key = 'title_sets_v2:m1'")
        conn.execute("UPDATE app_settings SET value = '[1]' WHERE key = 'title_edit_v2:m1'")
        conn.commit()
        conn.close()
        keys = self.store.collect_storage_keys("m1")
        phase("unreadable settings keys=%s", sorted(keys))
        self.assertNotIn("assets/fr.txt", keys)
        self.assertIn("assets/orig.txt", keys)


if __name__ == "__main__":
    unittest.main()
