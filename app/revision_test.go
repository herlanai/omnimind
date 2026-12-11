package main

import (
	"context"
	"testing"
)

func TestRevisionPreservesOtherEdits(t *testing.T) {
	store := &Store{root: t.TempDir()}
	api := &API{store: store}
	key := DocumentKey{Project: "slow-notes", ID: "attention"}
	err := store.edit(key, func(d *Document) error {
		d.Body = "最近更新的标题\n\n待替换的段落\n\n新的结尾"
		d.Messages = append(d.Messages,
			Message{ID: "whole", Status: "pending", Target: "article", Base: "过期全文", Proposal: "覆盖全文"},
			Message{ID: "part", Status: "pending", Target: "selection", Base: "待替换的段落", Proposal: "已改写的段落"},
		)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.resolveRevision(context.Background(), revisionRequest{DocumentKey: key, Message: "whole", Apply: true})
	if err == nil {
		t.Fatal("a stale full-document proposal must not apply")
	}
	_, err = api.resolveRevision(context.Background(), revisionRequest{DocumentKey: key, Message: "part", Apply: true})
	if err != nil {
		t.Fatal(err)
	}
	w, err := store.load()
	if err != nil {
		t.Fatal(err)
	}
	d, err := w.Projects[0].document(key.ID)
	if err != nil {
		t.Fatal(err)
	}
	if d.Body != "最近更新的标题\n\n已改写的段落\n\n新的结尾" || d.Messages[0].Status != "pending" || d.Messages[1].Status != "applied" {
		t.Fatalf("unexpected saved revision: %+v", d)
	}
}
