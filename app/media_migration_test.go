package main

import (
	"database/sql"
	"path/filepath"
	"slices"
	"testing"
)

func TestMigrateV2ProjectMediaToSeparateDatabase(t *testing.T) {
	root := t.TempDir()
	ctx := t.Context()
	const shared = "/generated-media/ffffffffffffffffffffffff.png"
	const cover = "/generated-media/000000000000000000000001.jpeg"
	const body = "![已从素材库移除的封面](" + cover + ")"
	key := DocumentKey{Project: "b", ID: "article"}

	// Freeze the old schema: these tables belonged to the workspace and had
	// foreign keys to its projects. The insertion order differs from URL order.
	legacy, err := sql.Open("sqlite", filepath.Join(root, "workspace.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer legacy.Close()
	if _, err := legacy.Exec(studioSchema + `
		CREATE TABLE project_media (
			project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
			url TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(project_id,url));
		CREATE TABLE removed_project_media (
			project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
			url TEXT NOT NULL, PRIMARY KEY(project_id,url));
		INSERT INTO projects VALUES ('a','第一期'),('b','第二期');
		INSERT INTO project_media VALUES
			('b','` + shared + `','第二期插图.png'),
			('a','` + shared + `','原图.png'),
			('a','` + cover + `','封面.jpeg');
		INSERT INTO removed_project_media VALUES ('b','` + cover + `');
		PRAGMA user_version=2;`); err != nil {
		t.Fatal(err)
	}
	content, err := documentPayload(Document{ID: key.ID, Kind: "article", Title: "旧文", Body: body})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.Exec("INSERT INTO documents VALUES (?,?,?)", key.ID, key.Project, content); err != nil {
		t.Fatal(err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}

	count := func(db *sql.DB, want int, query string, args ...any) {
		t.Helper()
		var got int
		if err := db.QueryRowContext(ctx, query, args...).Scan(&got); err != nil || got != want {
			t.Fatalf("%s %v: got %d, want %d, error %v", query, args, got, want, err)
		}
	}
	verify := func(wantBody string) {
		t.Helper()
		store := &Store{root: root}
		defer store.close()
		ws, err := store.load()
		if err != nil {
			t.Fatal(err)
		}
		if len(ws.Projects) != 2 || len(ws.Projects[1].Documents) != 1 || ws.Projects[1].Documents[0].Body != wantBody {
			t.Fatalf("article changed during migration: %+v", ws)
		}
		db, err := store.database()
		if err != nil {
			t.Fatal(err)
		}
		count(db, 0, `SELECT count(*) FROM main.sqlite_master
			WHERE name IN ('project_media','removed_project_media','media_index')`)
		count(db, 3, "SELECT count(*) FROM media.project_media")
		for project, want := range map[string][]material{
			"a": {{URL: cover, Name: "封面.jpeg"}, {URL: shared, Name: "原图.png"}},
			"b": {{URL: shared, Name: "第二期插图.png"}},
		} {
			got, err := store.listMedia(ctx, mediaRequest{Project: project})
			if err != nil || !slices.Equal(got, want) {
				t.Fatalf("media in %s: got %+v, want %+v, error %v", project, got, want, err)
			}
		}
		store.close()

		// Opening the second file alone guards against tables resolving to main.
		media, err := sql.Open("sqlite", filepath.Join(root, "media.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		defer media.Close()
		count(media, 3, "SELECT count(*) FROM project_media")
		count(media, 1, "SELECT count(*) FROM removed_project_media WHERE project_id='b' AND url=?", cover)
		count(media, 2, "SELECT count(*) FROM media_index")
		count(media, 1, "SELECT count(*) FROM media_index WHERE url=?", shared)
		count(media, 1, "SELECT count(*) FROM media_index WHERE url=?", cover)
	}

	verify(body)
	store := &Store{root: root}
	defer store.close()
	const edited = body + "\n\n继续编辑"
	if err := store.edit(key, func(doc *Document) error { doc.Body = edited; return nil }); err != nil {
		t.Fatal(err)
	}
	store.close()
	verify(edited)
}

func TestMediaMigrationConflictRollsBackBothFiles(t *testing.T) {
	root := t.TempDir()
	open := func(name string) *sql.DB {
		t.Helper()
		db, err := sql.Open("sqlite", filepath.Join(root, name+".sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		return db
	}
	workspace, library := open("workspace"), open("media")
	if _, err := workspace.Exec(studioSchema + `
		CREATE TABLE project_media(project_id TEXT,url TEXT,name TEXT,PRIMARY KEY(project_id,url));
		INSERT INTO projects VALUES('p','项目');
		INSERT INTO project_media VALUES('p','a','图片甲'),('p','b','图片乙');
		PRAGMA user_version=2;`); err != nil {
		t.Fatal(err)
	}
	if _, err := library.Exec(`CREATE TABLE project_media(project_id TEXT,url TEXT,name TEXT,PRIMARY KEY(project_id,url));
		INSERT INTO project_media VALUES('p','b','名称冲突');`); err != nil {
		t.Fatal(err)
	}
	s := &Store{root: root}
	defer s.close()
	if _, err := s.database(); err == nil {
		t.Fatal("expected a conflict when migrating inconsistent filenames")
	}
	var version, rows int
	if err := workspace.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 2 {
		t.Fatalf("version changed: %d %v", version, err)
	}
	if err := workspace.QueryRow("SELECT count(*) FROM project_media").Scan(&rows); err != nil || rows != 2 {
		t.Fatalf("old media lost: %d %v", rows, err)
	}
	if err := library.QueryRow("SELECT count(*) FROM project_media").Scan(&rows); err != nil || rows != 1 {
		t.Fatalf("partially migrated library: %d %v", rows, err)
	}
	var name string
	if err := library.QueryRow("SELECT name FROM project_media WHERE url='b'").Scan(&name); err != nil || name != "名称冲突" {
		t.Fatalf("existing file modified: %q %v", name, err)
	}
}
