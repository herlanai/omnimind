package main

import (
	"bytes"
	"database/sql"
	"image"
	"image/png"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestListAllMediaGroupsSourcesAndKeepsProjectScope(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	all := func() []sharedMaterial {
		t.Helper()
		result, err := s.searchMedia(ctx, mediaSearch{})
		items := result.Items
		if err != nil || items == nil {
			t.Fatalf("expected gallery array: %+v %v", items, err)
		}
		return items
	}
	if items := all(); len(items) != 0 {
		t.Fatalf("empty gallery: %+v", items)
	}

	const shared = "/generated-media/0123456789abcdef12345678.png"
	const other = "/generated-media/0123456789abcdef12345679.jpeg"
	first, err := s.createProject("第一期")
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.createProject("第二期")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range []mediaSource{
		{Project: first.ID, Name: "原图.png"},
		{Project: second.ID, Name: "新文件名.png"},
	} {
		if err := s.registerMaterial(entry.Project, material{URL: shared, Name: entry.Name}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.registerMaterial(first.ID, material{URL: other, Name: "独有.jpeg"}); err != nil {
		t.Fatal(err)
	}
	// Older workspaces may have a placeholder for the newest association.
	if err := s.registerMaterial("scraps", material{URL: shared, Name: "作品图片"}); err != nil {
		t.Fatal(err)
	}
	want := []mediaSource{
		{Project: "scraps", ProjectName: "灵感手记", Name: "作品图片"},
		{Project: second.ID, ProjectName: second.Name, Name: "新文件名.png"},
		{Project: first.ID, ProjectName: first.Name, Name: "原图.png"},
	}
	items := all()
	if len(items) != 2 || items[0].URL != shared || items[0].Name != "新文件名.png" || !slices.Equal(items[0].Sources, want) ||
		items[1].URL != other || len(items[1].Sources) != 1 || items[1].Sources[0].Project != first.ID {
		t.Fatalf("wrong order, name or sources: %+v", items)
	}
	local, err := s.listMedia(ctx, mediaRequest{Project: "scraps"})
	if err != nil || !slices.Equal(local, []material{{URL: shared, Name: "作品图片"}}) {
		t.Fatalf("gallery affected project scope: %+v %v", local, err)
	}
	remove := func(project string) {
		t.Helper()
		if ok, err := s.deleteMedia(ctx, deleteMediaRequest{Project: project, URL: shared}); err != nil || !ok {
			t.Fatalf("delete %s: %v %v", project, ok, err)
		}
	}
	remove(second.ID)
	items = all()
	if len(items) != 2 || items[0].Name != "原图.png" || !slices.Equal(items[0].Sources, []mediaSource{want[0], want[2]}) {
		t.Fatalf("deleted source still present: %+v", items)
	}
	remove("scraps")
	if items = all(); len(items) != 2 || items[0].URL != other || items[1].URL != shared {
		t.Fatalf("did not reorder after removing newest association: %+v", items)
	}
	remove(first.ID)
	if items = all(); len(items) != 1 || items[0].URL != other {
		t.Fatalf("last association removed but item still listed: %+v", items)
	}
}

func TestDeleteMediaKeepsReferencesAndVersions(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	key := DocumentKey{Project: "slow-notes", ID: "attention"}
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	picture, err := s.storeMaterial("示例图片", buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	for _, project := range []string{key.Project, "scraps"} {
		if err := s.registerMaterial(project, picture); err != nil {
			t.Fatal(err)
		}
	}
	body := "正文\n\n![图](" + picture.URL + ")"
	save := func(content string) {
		t.Helper()
		if err := s.edit(key, func(doc *Document) error { doc.Body = content; return nil }); err != nil {
			t.Fatal(err)
		}
	}
	list := func(project string, want ...material) {
		t.Helper()
		items, err := s.listMedia(ctx, mediaRequest{Project: project})
		if err != nil || !slices.Equal(items, want) {
			t.Fatalf("media in %q = %+v, expected %+v: %v", project, items, want, err)
		}
	}
	save(body)
	versions, err := s.versions(ctx, VersionRequest{DocumentKey: key})
	if err != nil || len(versions) != 2 {
		t.Fatalf("initial versions: %+v %v", versions, err)
	}
	req := deleteMediaRequest{Project: key.Project, URL: picture.URL}
	for _, want := range []bool{true, false} {
		if removed, err := s.deleteMedia(ctx, req); err != nil || removed != want {
			t.Fatalf("removed=%v, expected %v: %v", removed, want, err)
		}
	}
	list(key.Project)
	list("scraps", picture)
	after, err := s.versions(ctx, VersionRequest{DocumentKey: key})
	if err != nil || !slices.Equal(versions, after) {
		t.Fatalf("deletion altered versions: %+v %v", after, err)
	}
	ws, err := s.load()
	if err != nil || ws.Projects[0].Documents[0].Body != body {
		t.Fatalf("deletion altered article: %v", err)
	}

	save(body + "\n\n继续编辑")
	list(key.Project)
	save("无图")
	s.close()
	restored, err := s.restoreVersion(ctx, VersionRequest{DocumentKey: key, Version: versions[0].ID})
	if err != nil || restored.Body != body {
		t.Fatalf("version restore failed: %v", err)
	}
	if err := s.transaction(backfillMedia); err != nil {
		t.Fatal(err)
	}
	s.close()
	list(key.Project)
	list("scraps", picture)
	data, err := fs.ReadFile(generatedAssets{root: s.root}, strings.TrimPrefix(picture.URL, "/"))
	if err != nil || !bytes.Equal(data, buf.Bytes()) {
		t.Fatalf("missing original image: %v", err)
	}

	picture.Name = "重新加入"
	if err := s.registerMaterial(key.Project, picture); err != nil {
		t.Fatal(err)
	}
	list(key.Project, picture)
}

func TestDeleteMediaUpgradeAndValidation(t *testing.T) {
	// Recreate a pre-deletion v2 workspace to exercise the additive upgrade.
	root := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(root, "workspace.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(studioSchema + `
		CREATE TABLE project_media(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
			url TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(project_id,url));
		INSERT INTO projects VALUES ('existing','旧项目');
		INSERT INTO project_media VALUES('existing','/generated-media/1234567890abcdef12345678.svg','旧图');
		PRAGMA user_version=2;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	s := &Store{root: root}
	defer s.close()
	const url = "/generated-media/1234567890abcdef12345678.svg"
	for _, in := range []deleteMediaRequest{
		{Project: " ", URL: url}, {Project: "existing"}, {Project: "existing", URL: "https://example.org" + url},
		{Project: "existing", URL: url + "?path=1"}, {Project: "existing", URL: "../" + url},
	} {
		if ok, err := s.deleteMedia(ctx, in); ok || err == nil {
			t.Fatalf("accepted invalid request %+v", in)
		}
	}
	if ok, err := s.deleteMedia(ctx, deleteMediaRequest{Project: "unknown", URL: url}); err != nil || ok {
		t.Fatalf("unexpected result for missing project: %v %v", ok, err)
	}
	items, err := s.listMedia(ctx, mediaRequest{Project: "existing"})
	if err != nil || len(items) != 1 || items[0].Name != "旧图" {
		t.Fatalf("legacy media lost: %+v %v", items, err)
	}
	if ok, err := s.deleteMedia(ctx, deleteMediaRequest{Project: "existing", URL: url}); err != nil || !ok {
		t.Fatalf("legacy delete: %v %v", ok, err)
	}
}
