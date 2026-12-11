package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestSQLiteMigrationConversationAndRestore(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	project := Project{ID: "project", Name: "原项目"}
	article := Document{ID: "article", Title: "原作品", Body: "原文", Kind: "article", Theme: "paper"}
	for i := range 18 {
		article.Messages = append(article.Messages, Message{ID: fmt.Sprint(i), Text: fmt.Sprint(i), Role: "user"})
	}
	project.Documents = []Document{article}
	legacy, err := json.Marshal(Workspace{Projects: []Project{project}})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "workspace.json")
	if err := os.WriteFile(path, legacy, 0600); err != nil {
		t.Fatal(err)
	}

	store := &Store{root: root}
	defer store.close()
	key := DocumentKey{Project: project.ID, ID: article.ID}
	workbench, err := store.loadWorkspace(false)
	if err != nil {
		t.Fatal(err)
	}
	migrated := workbench.Projects[0].Documents[0]
	if migrated.Title != article.Title || migrated.Body != article.Body || migrated.Slides == nil || len(migrated.Messages) != 0 {
		t.Fatalf("incorrect migrated document: %+v", migrated)
	}
	latest, err := store.conversation(ctx, ConversationRequest{DocumentKey: key})
	if err != nil || len(latest.Messages) != 16 || !latest.More || latest.Messages[0].ID != "2" {
		t.Fatalf("incorrect latest page: %+v, %v", latest, err)
	}
	earlier, err := store.conversation(ctx, ConversationRequest{DocumentKey: key, Before: latest.Messages[0].ID})
	if err != nil || earlier.More || !slices.Equal(earlier.Messages, article.Messages[:2]) {
		t.Fatalf("incorrect older page: %+v, %v", earlier, err)
	}

	if err := store.edit(key, func(d *Document) error {
		d.Messages = append(d.Messages, Message{ID: "assistant", Role: "assistant", Proposal: "AI 正文", Target: "article", Base: article.Body, Status: "pending"})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	versions, err := store.versions(ctx, VersionRequest{DocumentKey: key})
	if err != nil || len(versions) != 1 || versions[0].Reason != "initial" {
		t.Fatalf("conversation created a content revision: %+v, %v", versions, err)
	}
	initial := VersionRequest{DocumentKey: key, Version: versions[0].ID}
	api := &API{store: store}
	if _, err := api.resolveRevision(ctx, revisionRequest{DocumentKey: key, Message: "assistant", Apply: true}); err != nil {
		t.Fatal(err)
	}
	if restored, err := store.restoreVersion(ctx, initial); err != nil || restored.Body != article.Body {
		t.Fatalf("restore failed: %+v, %v", restored, err)
	}

	store.close()
	versions, err = store.versions(ctx, VersionRequest{DocumentKey: key})
	if err != nil || len(versions) != 3 || versions[0].Reason != "restore" || versions[1].Reason != "ai" {
		t.Fatalf("incorrect version history after reopening database: %+v, %v", versions, err)
	}
	full, err := store.load()
	if err != nil {
		t.Fatal(err)
	}
	saved := full.Projects[0].Documents[0]
	if saved.Body != article.Body || len(saved.Messages) != 19 || saved.Messages[18].Status != "applied" {
		t.Fatalf("restore changed the conversation: %+v", saved)
	}
	if raw, err := os.ReadFile(path); err != nil || string(raw) != string(legacy) {
		t.Fatalf("legacy workspace was modified: %v", err)
	}
}
