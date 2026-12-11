package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type SlideElement struct {
	ID    string  `json:"id"`
	Kind  string  `json:"kind"`
	Value string  `json:"value,omitempty"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	W     float64 `json:"w"`
	H     float64 `json:"h"`
}

type Slide struct {
	Title    string         `json:"title"`
	Body     string         `json:"body"`
	Layout   string         `json:"layout"`
	Elements []SlideElement `json:"elements,omitempty"`
}

type Message struct {
	ModelChoice
	ID       string `json:"id"`
	Role     string `json:"role"`
	Text     string `json:"text"`
	Agent    string `json:"agent,omitempty"`
	Proposal string `json:"proposal,omitempty"`
	Base     string `json:"base,omitempty"`
	Target   string `json:"target,omitempty"`
	Slide    int    `json:"slide"`
	Status   string `json:"status,omitempty"`
}

type Document struct {
	ID       string    `json:"id"`
	Kind     string    `json:"kind"`
	Title    string    `json:"title"`
	Body     string    `json:"body"`
	Cover    string    `json:"cover"`
	Theme    string    `json:"theme"`
	Slides   []Slide   `json:"slides"`
	Messages []Message `json:"messages"`
	Updated  string    `json:"updated"`
}

type Project struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Documents []Document `json:"documents"`
}

type Workspace struct {
	Projects []Project `json:"projects"`
}

type Store struct {
	mu   sync.Mutex
	root string
	db   *sql.DB
}

func identifier() string {
	var id [12]byte
	rand.Read(id[:])
	return hex.EncodeToString(id[:])
}

func now() string { return time.Now().UTC().Format(time.RFC3339) }

func writeAtomic(path string, data []byte) error {
	temp, err := os.CreateTemp(filepath.Dir(path), ".omnimind-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, writeErr := temp.Write(data)
	syncErr := temp.Sync()
	closeErr := temp.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		return err
	}
	return os.Rename(temp.Name(), path)
}

func (w *Workspace) project(id string) (*Project, error) {
	index := slices.IndexFunc(w.Projects, func(p Project) bool { return p.ID == id })
	if index < 0 {
		return nil, errors.New("找不到项目")
	}
	return &w.Projects[index], nil
}

func (p *Project) document(id string) (*Document, error) {
	index := slices.IndexFunc(p.Documents, func(d Document) bool { return d.ID == id })
	if index < 0 {
		return nil, errors.New("找不到作品")
	}
	return &p.Documents[index], nil
}

type DocumentKey struct {
	Project string `json:"project"`
	ID      string `json:"id"`
}

func (s *Store) createProject(name string) (Project, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 80 {
		return Project{}, errors.New("请输入 1–80 字的项目名称")
	}
	project := Project{ID: identifier(), Name: name, Documents: []Document{}}
	err := s.transaction(func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO projects(id, name) VALUES (?, ?)", project.ID, project.Name)
		return err
	})
	return project, err
}

func (s *Store) createDocument(projectID, kind string) (Document, error) {
	document := Document{
		ID: identifier(), Kind: kind, Title: "未命名文章", Theme: "editorial",
		Updated: now(), Slides: []Slide{}, Messages: []Message{},
	}
	switch kind {
	case "article":
	case "slides":
		document.Title = "未命名演示"
		document.Slides = []Slide{{Title: "演示标题", Layout: "cover"}}
	default:
		return Document{}, errors.New("不支持的作品类型")
	}
	err := s.transaction(func(tx *sql.Tx) error {
		return insertDocument(tx, projectID, document, "initial")
	})
	return document, err
}

func (s *Store) agentDirectory(project string) (string, error) {
	db, err := s.database()
	if err != nil {
		return "", err
	}
	var exists int
	if err := db.QueryRow("SELECT 1 FROM projects WHERE id = ?", project).Scan(&exists); err != nil {
		return "", err
	}
	if project == "" || project == "." || project == ".." || filepath.Base(project) != project {
		return "", errors.New("无效的项目")
	}
	dir := filepath.Join(s.root, "projects", project)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", fmt.Errorf("创建项目目录失败: %w", err)
	}
	return dir, nil
}
