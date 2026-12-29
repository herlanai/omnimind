package main

import (
	"context"
	"errors"
	"strings"
)

func (a *API) deleteDocument(ctx context.Context, key DocumentKey) (bool, error) {
	if strings.TrimSpace(key.Project) == "" || strings.TrimSpace(key.ID) == "" {
		return false, errors.New("请先选择要删除的作品")
	}
	// Keep agent admission and deletion mutually exclusive. A cancelled job
	// may still be saving its final message until finished is set.
	a.jobsMu.Lock()
	defer a.jobsMu.Unlock()
	if job := a.jobs[key]; job != nil && job.finished.IsZero() {
		return false, errors.New("当前作品的 AI 任务尚未结束，请先停止或等待完成后再删除")
	}
	db, err := a.store.database()
	if err != nil {
		return false, err
	}
	// SQLite cascades messages and versions in this statement. Media belongs
	// to the project and stays available even after its last work is removed.
	result, err := db.ExecContext(ctx, "DELETE FROM documents WHERE project_id=? AND id=?", key.Project, key.ID)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if n == 0 {
		return false, errors.New("找不到作品")
	}
	delete(a.jobs, key)
	return true, nil
}
