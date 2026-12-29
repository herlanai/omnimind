package main

import (
	"bytes"
	"context"
	"io/fs"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestDeleteDocumentScopeAndPersistence(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	api := &API{store: s, agentContext: ctx}
	p, err := s.createProject("删除测试")
	if err != nil {
		t.Fatal(err)
	}
	image := []byte(`<svg width="30" height="30"><rect width="30" height="30" fill="blue"/></svg>`)
	pic, err := s.storeMaterial("示例.svg", image)
	if err != nil {
		t.Fatal(err)
	}
	makeDoc := func(project, body string) DocumentKey {
		t.Helper()
		doc, err := s.createDocument(project, "article")
		if err != nil {
			t.Fatal(err)
		}
		key := DocumentKey{Project: project, ID: doc.ID}
		if err := s.edit(key, func(d *Document) error {
			d.Title = "同名文章"
			d.Body = body
			d.Messages = []Message{{ID: "m", Role: "user", Text: body}}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return key
	}
	target := makeDoc(p.ID, "![原图]("+pic.URL+")")
	sibling := makeDoc(p.ID, "同项目其他文章")
	other := makeDoc("scraps", "另一个项目")
	api.jobs = map[DocumentKey]*agentJob{target: {finished: time.Now()}, sibling: {}}
	for _, invalid := range []DocumentKey{{}, {Project: p.ID}, {ID: target.ID}, {Project: "scraps", ID: target.ID}} {
		if ok, err := api.deleteDocument(ctx, invalid); ok || err == nil {
			t.Fatalf("accepted invalid key: %+v", invalid)
		}
	}
	if ok, err := api.deleteDocument(ctx, target); !ok || err != nil {
		t.Fatalf("delete: %v %v", ok, err)
	}
	if api.jobs[target] != nil || api.jobs[sibling] == nil {
		t.Fatal("wrong agent job cache after deletion")
	}
	if ok, err := api.deleteDocument(ctx, target); ok || err == nil {
		t.Fatal("reported a second deletion")
	}
	if ok, err := api.startAgent(ctx, AgentRequest{DocumentKey: target, Mode: "chat", Prompt: "迟到的请求"}); ok || err == nil || api.jobs[target] != nil {
		t.Fatalf("started a job on a deleted document: %v %v", ok, err)
	}
	if _, err := api.saveDocument(ctx, saveRequest{DocumentKey: target, Title: "迟到的自动保存", Theme: "paper"}); err == nil {
		t.Fatal("stale save succeeded")
	}

	s.close()
	ws, err := s.load()
	if err != nil {
		t.Fatal(err)
	}
	// Query raw tables because history APIs join documents and could mask
	// orphan rows if the SQLite foreign-key cascades were disabled.
	db, err := s.database()
	if err != nil {
		t.Fatal(err)
	}
	var docs, messages, versions int
	if err := db.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM documents WHERE id=?),
		(SELECT count(*) FROM messages WHERE document_id=?),
		(SELECT count(*) FROM document_versions WHERE document_id=?)`, target.ID, target.ID, target.ID).Scan(&docs, &messages, &versions); err != nil || docs+messages+versions != 0 {
		t.Fatalf("remaining document/message/version rows %d/%d/%d: %v", docs, messages, versions, err)
	}
	for key, body := range map[DocumentKey]string{sibling: "同项目其他文章", other: "另一个项目"} {
		project, err := ws.project(key.Project)
		if err != nil {
			t.Fatal(err)
		}
		doc, err := project.document(key.ID)
		if err != nil || doc.Title != "同名文章" || doc.Body != body || len(doc.Messages) != 1 || doc.Messages[0].Text != body {
			t.Fatalf("damaged unrelated article: %+v %v", doc, err)
		}
		versions, err := s.versions(ctx, VersionRequest{DocumentKey: key})
		if err != nil || len(versions) != 2 {
			t.Fatalf("damaged unrelated history: %+v %v", versions, err)
		}
	}
	items, err := s.listMedia(ctx, mediaRequest{Project: p.ID})
	if err != nil || len(items) != 1 || items[0].URL != pic.URL {
		t.Fatalf("lost project media: %+v %v", items, err)
	}
	data, err := fs.ReadFile(generatedAssets{root: s.root}, strings.TrimPrefix(pic.URL, "/"))
	if err != nil || !bytes.Contains(data, []byte("blue")) {
		t.Fatalf("lost original image: %v", err)
	}
}

func TestDeleteDocumentWaitsForAgentAndKeepsEmptyProject(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	started := make(chan struct{})
	s, _ := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
		close(started)
		select {
		case <-r.Context().Done():
		case <-ctx.Done():
		}
	})
	api := &API{store: s, agentContext: ctx}
	defer func() { cancel(); api.jobWorkers.Wait() }()
	doc, err := s.createDocument("scraps", "slides")
	if err != nil {
		t.Fatal(err)
	}
	key := DocumentKey{Project: "scraps", ID: doc.ID}
	if ok, err := api.startAgent(ctx, AgentRequest{DocumentKey: key, Mode: "chat", Prompt: "整理演示文稿"}); err != nil || !ok {
		t.Fatalf("start: %v %v", ok, err)
	}
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("provider not started")
	}
	if ok, err := api.deleteDocument(ctx, key); ok || err == nil || !strings.Contains(err.Error(), "AI") {
		t.Fatalf("allowed deletion during active agent run: %v %v", ok, err)
	}
	if ok, err := api.stopAgent(ctx, agentJobKey{DocumentKey: key}); !ok || err != nil {
		t.Fatalf("stop: %v %v", ok, err)
	}
	api.jobWorkers.Wait()
	if ok, err := api.deleteDocument(ctx, key); !ok || err != nil {
		t.Fatalf("delete after stop: %v %v", ok, err)
	}
	if api.jobs[key] != nil {
		t.Fatal("old job cached after deletion")
	}
	s.close()
	ws, err := s.load()
	if err != nil {
		t.Fatal(err)
	}
	p, err := ws.project(key.Project)
	if err != nil || p.Documents == nil || len(p.Documents) != 0 {
		t.Fatalf("expected empty project: %+v %v", p, err)
	}
}
