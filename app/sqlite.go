package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"time"

	_ "github.com/liustack/sqlite"
)

const studioSchema = `
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE documents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    content BLOB NOT NULL
);
CREATE TABLE messages (
    sequence INTEGER PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL,
    content BLOB NOT NULL,
    UNIQUE(document_id, message_id)
);
CREATE TABLE document_versions (
    id INTEGER PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    created TEXT NOT NULL,
    reason TEXT NOT NULL,
    title TEXT NOT NULL,
    content BLOB NOT NULL
);
CREATE INDEX versions_by_document ON document_versions(document_id, id DESC);
`

func (s *Store) database() (*sql.DB, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db != nil {
		return s.db, nil
	}
	for _, name := range []string{"workspace.sqlite", "media.sqlite"} {
		file, err := os.OpenFile(filepath.Join(s.root, name), os.O_CREATE|os.O_RDWR, 0600)
		if err != nil {
			return nil, err
		}
		if err := file.Close(); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", filepath.Join(s.root, "workspace.sqlite"))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := initializeSQLite(db, s.root); err != nil {
		db.Close()
		return nil, fmt.Errorf("无法打开本地工作区：%w", err)
	}
	s.db = db
	s.wakeMediaIndex()
	return db, nil
}

func (s *Store) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db != nil {
		s.db.Close()
		s.db = nil
	}
}

func initializeSQLite(db *sql.DB, root string) error {
	// Single connection, two files. Rollback journals allow SQLite to commit
	// document edits and their material associations atomically across files.
	if _, err := db.Exec("ATTACH DATABASE ? AS media", filepath.Join(root, "media.sqlite")); err != nil {
		return err
	}
	if _, err := db.Exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA main.journal_mode=DELETE; PRAGMA media.journal_mode=DELETE"); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var schema int
	if err := tx.QueryRow("PRAGMA user_version").Scan(&schema); err != nil {
		return err
	}
	if schema > 3 {
		return errors.New("当前应用不支持此工作区数据库版本")
	}
	if schema == 0 {
		if _, err := tx.Exec(studioSchema); err != nil {
			return err
		}
	}
	if err := initializeMediaDB(tx, schema); err != nil {
		return err
	}
	if _, err := tx.Exec("PRAGMA main.user_version=3"); err != nil {
		return err
	}
	if schema != 0 {
		return tx.Commit()
	}
	workspace := sampleWorkspace()
	old, err := os.ReadFile(filepath.Join(root, "workspace.json"))
	switch {
	case err == nil:
		workspace = Workspace{}
		if err := json.Unmarshal(old, &workspace); err != nil {
			return fmt.Errorf("旧工作区无法迁移：%w", err)
		}
	case !errors.Is(err, os.ErrNotExist):
		return err
	}
	for _, p := range workspace.Projects {
		if _, err := tx.Exec("INSERT INTO projects(id, name) VALUES (?, ?)", p.ID, p.Name); err != nil {
			return err
		}
		for _, d := range p.Documents {
			if err := insertDocument(tx, p.ID, d, "initial"); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func (s *Store) transaction(fn func(*sql.Tx) error) error {
	db, err := s.database()
	if err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.wakeMediaIndex()
	return nil
}

func documentPayload(d Document) ([]byte, error) {
	d.Messages = nil
	if d.Slides == nil {
		d.Slides = []Slide{}
	}
	return json.Marshal(d)
}

func insertDocument(tx *sql.Tx, project string, doc Document, reason string) error {
	content, err := documentPayload(doc)
	if err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO documents(id, project_id, content) VALUES (?, ?, ?)", doc.ID, project, content); err != nil {
		return err
	}
	if err := saveMessages(tx, doc.ID, nil, doc.Messages); err != nil {
		return err
	}
	if err := trackDocumentMedia(tx, project, content); err != nil {
		return err
	}
	return insertVersion(tx, doc, reason, content)
}

func saveMessages(tx *sql.Tx, docID string, before, after []Message) error {
	for i, message := range after {
		if i < len(before) && before[i] == message {
			continue
		}
		content, err := json.Marshal(message)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO messages(document_id, message_id, content) VALUES (?, ?, ?)
			ON CONFLICT(document_id, message_id) DO UPDATE SET content=excluded.content`, docID, message.ID, content); err != nil {
			return err
		}
	}
	return nil
}

func readMessages(tx *sql.Tx, id string, limit int) ([]Message, error) {
	rows, err := tx.Query(`SELECT content FROM messages WHERE document_id=? ORDER BY sequence DESC LIMIT ?`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages := []Message{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var message Message
		if err := json.Unmarshal(raw, &message); err != nil {
			return nil, err
		}
		messages = append(messages, message)
	}
	slices.Reverse(messages)
	return messages, rows.Err()
}

func (s *Store) load() (Workspace, error) { return s.loadWorkspace(true) }

func (s *Store) loadWorkspace(withMessages bool) (Workspace, error) {
	workspace := Workspace{Projects: []Project{}}
	err := s.transaction(func(tx *sql.Tx) error {
		rows, err := tx.Query(`SELECT p.id, p.name, d.content FROM projects p
			LEFT JOIN documents d ON d.project_id=p.id ORDER BY p.rowid, d.rowid`)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id, name string
			var raw []byte
			if err := rows.Scan(&id, &name, &raw); err != nil {
				rows.Close()
				return err
			}
			if len(workspace.Projects) == 0 || workspace.Projects[len(workspace.Projects)-1].ID != id {
				workspace.Projects = append(workspace.Projects, Project{ID: id, Name: name, Documents: []Document{}})
			}
			if raw == nil {
				continue
			}
			var doc Document
			if err := json.Unmarshal(raw, &doc); err != nil {
				rows.Close()
				return err
			}
			doc.Messages = []Message{}
			p := &workspace.Projects[len(workspace.Projects)-1]
			p.Documents = append(p.Documents, doc)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return err
		}
		if withMessages {
			for i := range workspace.Projects {
				for j := range workspace.Projects[i].Documents {
					d := &workspace.Projects[i].Documents[j]
					d.Messages, err = readMessages(tx, d.ID, -1)
					if err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	return workspace, err
}

func (s *Store) edit(key DocumentKey, edit func(*Document) error) error {
	return s.editVersion(key, "save", func(_ *sql.Tx, d *Document) error { return edit(d) })
}

func (s *Store) editVersion(key DocumentKey, reason string, edit func(*sql.Tx, *Document) error) error {
	return s.transaction(func(tx *sql.Tx) error {
		var raw []byte
		err := tx.QueryRow("SELECT content FROM documents WHERE project_id=? AND id=?", key.Project, key.ID).Scan(&raw)
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("找不到作品")
		}
		if err != nil {
			return err
		}
		var doc Document
		if err := json.Unmarshal(raw, &doc); err != nil {
			return err
		}
		doc.Messages, err = readMessages(tx, key.ID, -1)
		if err != nil {
			return err
		}
		before := doc
		before.Messages = slices.Clone(doc.Messages)
		before.Slides = slices.Clone(doc.Slides)
		if err := edit(tx, &doc); err != nil {
			return err
		}
		if err := saveMessages(tx, doc.ID, before.Messages, doc.Messages); err != nil {
			return err
		}
		if before.Title == doc.Title && before.Body == doc.Body && before.Cover == doc.Cover &&
			before.Theme == doc.Theme && slices.EqualFunc(before.Slides, doc.Slides, func(a, b Slide) bool {
			return a.Title == b.Title && a.Body == b.Body && a.Layout == b.Layout && slices.Equal(a.Elements, b.Elements)
		}) {
			return nil
		}
		content, err := documentPayload(doc)
		if err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE documents SET content=? WHERE id=?", content, doc.ID); err != nil {
			return err
		}
		if err := trackDocumentMedia(tx, key.Project, content); err != nil {
			return err
		}
		return insertVersion(tx, doc, reason, content)
	})
}

type VersionInfo struct {
	ID      int64  `json:"id"`
	Created string `json:"created"`
	Reason  string `json:"reason"`
	Title   string `json:"title"`
}

type VersionRequest struct {
	DocumentKey
	Version int64 `json:"version"`
	Before  int64 `json:"before"`
}

func insertVersion(tx *sql.Tx, doc Document, reason string, content []byte) error {
	_, err := tx.Exec("INSERT INTO document_versions(document_id, created, reason, title, content) VALUES (?, ?, ?, ?, ?)",
		doc.ID, time.Now().UTC().Format(time.RFC3339Nano), reason, doc.Title, content)
	return err
}

func (s *Store) versions(_ context.Context, in VersionRequest) ([]VersionInfo, error) {
	db, err := s.database()
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT v.id, v.created, v.reason, v.title FROM document_versions v
		JOIN documents d ON d.id=v.document_id WHERE d.project_id=? AND d.id=? AND (?=0 OR v.id<?)
		ORDER BY v.id DESC LIMIT 40`, in.Project, in.ID, in.Before, in.Before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []VersionInfo{}
	for rows.Next() {
		var info VersionInfo
		if err := rows.Scan(&info.ID, &info.Created, &info.Reason, &info.Title); err != nil {
			return nil, err
		}
		result = append(result, info)
	}
	return result, rows.Err()
}

func versionContent(tx *sql.Tx, in VersionRequest) (Document, error) {
	var raw []byte
	err := tx.QueryRow(`SELECT v.content FROM document_versions v
		JOIN documents d ON d.id=v.document_id WHERE d.project_id=? AND d.id=? AND v.id=?`,
		in.Project, in.ID, in.Version).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return Document{}, errors.New("找不到这个版本")
	}
	var document Document
	if err != nil {
		return document, err
	}
	err = json.Unmarshal(raw, &document)
	document.Messages = []Message{}
	return document, err
}

func (s *Store) getVersion(_ context.Context, in VersionRequest) (Document, error) {
	var document Document
	err := s.transaction(func(tx *sql.Tx) error {
		var err error
		document, err = versionContent(tx, in)
		return err
	})
	return document, err
}

func (s *Store) restoreVersion(_ context.Context, in VersionRequest) (Document, error) {
	var restored Document
	err := s.editVersion(in.DocumentKey, "restore", func(tx *sql.Tx, d *Document) error {
		content, err := versionContent(tx, in)
		if err != nil {
			return err
		}
		d.Title, d.Body, d.Cover, d.Theme, d.Slides, d.Updated = content.Title, content.Body, content.Cover, content.Theme, content.Slides, now()
		restored = *d
		restored.Messages = []Message{}
		return nil
	})
	return restored, err
}

type ConversationRequest struct {
	DocumentKey
	Before string `json:"before"`
}

type ConversationPage struct {
	Messages []Message `json:"messages"`
	More     bool      `json:"more"`
}

func (s *Store) conversation(_ context.Context, in ConversationRequest) (ConversationPage, error) {
	out := ConversationPage{Messages: []Message{}}
	const pageSize = 16
	err := s.transaction(func(tx *sql.Tx) error {
		rows, err := tx.Query(`SELECT m.content FROM messages m JOIN documents d ON d.id=m.document_id
			WHERE d.id=? AND d.project_id=? AND (?='' OR m.sequence <
			(SELECT sequence FROM messages WHERE document_id=? AND message_id=?))
			ORDER BY m.sequence DESC LIMIT ?`, in.ID, in.Project, in.Before, in.ID, in.Before, pageSize+1)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var raw []byte
			if err := rows.Scan(&raw); err != nil {
				return err
			}
			var message Message
			if err := json.Unmarshal(raw, &message); err != nil {
				return err
			}
			out.Messages = append(out.Messages, message)
		}
		if len(out.Messages) > pageSize {
			out.More = true
			out.Messages = out.Messages[:pageSize]
		}
		slices.Reverse(out.Messages)
		return rows.Err()
	})
	return out, err
}
