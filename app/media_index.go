package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"image"
	"log"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// The queue lives in SQLite. Imported, generated and document-discovered
// assets share one record per URL. Only the last removal drops the index.
const mediaIndexSchema = `
CREATE INDEX IF NOT EXISTS media.media_by_url ON project_media(url);
CREATE TABLE IF NOT EXISTS media.media_index (
	id INTEGER PRIMARY KEY,
	url TEXT UNIQUE NOT NULL,
	state TEXT NOT NULL DEFAULT 'pending',
	width INTEGER NOT NULL DEFAULT 0,
	height INTEGER NOT NULL DEFAULT 0,
	format TEXT NOT NULL DEFAULT '',
	colors TEXT NOT NULL DEFAULT '',
	recognized_text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS media.media_pending ON media_index(id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS media.media_dimensions ON media_index(width,height);
CREATE INDEX IF NOT EXISTS media.media_format ON media_index(format);
CREATE VIRTUAL TABLE IF NOT EXISTS media.media_ocr USING fts5(words, tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS media.enqueue_media AFTER INSERT ON project_media BEGIN
	INSERT OR IGNORE INTO media_index(url) VALUES (new.url);
END;
CREATE TRIGGER IF NOT EXISTS media.unindex_media AFTER DELETE ON project_media
WHEN NOT EXISTS (SELECT 1 FROM project_media WHERE url=old.url) BEGIN
	DELETE FROM media_ocr WHERE rowid=(SELECT id FROM media_index WHERE url=old.url);
	DELETE FROM media_index WHERE url=old.url;
END;
INSERT OR IGNORE INTO media.media_index(url) SELECT url FROM media.project_media ORDER BY rowid;
UPDATE media.media_index SET state='pending' WHERE state IN ('partial','failed');
`

func initializeMediaDB(tx *sql.Tx, workspaceVersion int) error {
	var version int
	if err := tx.QueryRow("PRAGMA media.user_version").Scan(&version); err != nil {
		return err
	}
	if version > 1 {
		return errors.New("当前应用不支持此素材库版本")
	}
	if _, err := tx.Exec(mediaSchema); err != nil {
		return err
	}
	// v2 existed both before and after per-project exclusions were added.
	if workspaceVersion == 2 {
		for _, name := range []string{"project_media", "removed_project_media"} {
			var exists bool
			if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name=?)", name).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				continue
			}
			if _, err := tx.Exec("INSERT OR IGNORE INTO media." + name + " SELECT * FROM main." + name + " ORDER BY rowid"); err != nil {
				return err
			}
			var missing bool
			if err := tx.QueryRow("SELECT EXISTS(SELECT * FROM main." + name + " EXCEPT SELECT * FROM media." + name + ")").Scan(&missing); err != nil {
				return err
			}
			if missing {
				return errors.New("素材库迁移校验失败，已保留原工作区")
			}
			if _, err := tx.Exec("DROP TABLE main." + name); err != nil {
				return err
			}
		}
	}
	// Cross-database foreign keys are not supported. TEMP triggers on this
	// connection preserve validation and cascading project removal.
	if _, err := tx.Exec(`
		CREATE TEMP TRIGGER check_media_project BEFORE INSERT ON media.project_media
		WHEN NOT EXISTS (SELECT 1 FROM projects WHERE id=new.project_id) BEGIN
			SELECT RAISE(ABORT,'找不到项目');
		END;
		CREATE TEMP TRIGGER remove_project_media AFTER DELETE ON main.projects BEGIN
			DELETE FROM project_media WHERE project_id=old.id;
			DELETE FROM removed_project_media WHERE project_id=old.id;
		END;
	`); err != nil {
		return err
	}
	if workspaceVersion == 1 || (workspaceVersion == 3 && version == 0) {
		if err := backfillMedia(tx); err != nil {
			return err
		}
	}
	_, err := tx.Exec(mediaIndexSchema + "PRAGMA media.user_version=1;")
	return err
}

type mediaProperties struct {
	Width  int      `json:"width"`
	Height int      `json:"height"`
	Format string   `json:"format"`
	Colors []string `json:"colors"`
	State  string   `json:"state"`
}

// Signals coalesce, even when hundreds of files arrive in one import. Never
// hold the sole SQLite connection while decoding or running Vision.
func (s *Store) wakeMediaIndex() {
	select {
	case s.mediaWake <- struct{}{}:
	default:
	}
}

func (s *Store) runMediaIndex(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.mediaWake:
		}
		for ctx.Err() == nil {
			ok, err := s.indexNextMedia(ctx, recognizeMediaText)
			if err != nil && ctx.Err() == nil {
				log.Printf("素材索引更新失败：%v", err)
			}
			if err != nil || !ok {
				break
			}
		}
	}
}

func (s *Store) indexNextMedia(ctx context.Context, recognize func(string) (string, error)) (bool, error) {
	db, err := s.database()
	if err != nil {
		return false, err
	}
	var url string
	var id int64
	err = db.QueryRowContext(ctx, "SELECT id,url FROM media.media_index WHERE state='pending' ORDER BY id DESC LIMIT 1").Scan(&id, &url)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	meta, text := s.analyzeMedia(url, recognize)
	if runes := []rune(text); len(runes) > 32000 {
		text = string(runes[:32000])
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE media.media_index SET state=?,width=?,height=?,
		format=COALESCE(NULLIF(format,''),?),colors=?,recognized_text=?
		WHERE id=? AND url=? AND state='pending'`, meta.State, meta.Width, meta.Height, meta.Format, strings.Join(meta.Colors, " "), text, id, url)
	if err != nil {
		return false, err
	}
	// A deletion during recognition must never re-create a search hit.
	n, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if n > 0 && text != "" {
		// OCR can place spaces or line breaks inside a Chinese phrase.
		words := strings.Join(strings.Fields(strings.ToLower(norm.NFKC.String(text))), "")
		if _, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO media.media_ocr(rowid,words) VALUES (?,?)", id, words); err != nil {
			return false, err
		}
	}
	return true, tx.Commit()
}

func (s *Store) analyzeMedia(url string, recognize func(string) (string, error)) (mediaProperties, string) {
	failed := mediaProperties{State: "failed"}
	if url == "" || localMedia.FindString(url) != url {
		return failed, ""
	}
	dir := filepath.Join(s.root, generatedImageDirectory)
	path := filepath.Join(dir, filepath.Base(url))
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxGeneratedImage {
		return failed, ""
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return failed, ""
	}
	if strings.HasSuffix(url, ".svg") {
		w, h, colors, text, err := svgMetadata(data)
		if err != nil {
			return failed, ""
		}
		return mediaProperties{State: "ready", Format: "SVG", Width: w, Height: h, Colors: colors}, text
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 40_000_000 || (format != "png" && format != "jpeg") {
		return failed, ""
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return failed, ""
	}
	meta := mediaProperties{State: "ready", Format: strings.ToUpper(format), Width: cfg.Width, Height: cfg.Height, Colors: mediaPalette(img)}
	text, err := recognize(path)
	if err != nil {
		meta.State = "partial"
	}
	return meta, strings.TrimSpace(text)
}

func (s *Store) mediaText(ctx context.Context, in struct {
	URL string `json:"url"`
}) (string, error) {
	db, err := s.database()
	if err != nil {
		return "", err
	}
	var text string
	err = db.QueryRowContext(ctx, "SELECT recognized_text FROM media.media_index WHERE url=?", in.URL).Scan(&text)
	return text, err
}
