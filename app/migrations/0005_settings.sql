-- 3-2f: 관리자 설정 값(키·값). notify_email = 견적문의 알림 받는 주소("문의 설정" 화면, 관리자만). 값은 여기 쓰지 않는다.
CREATE TABLE app_settings (
  key        TEXT    PRIMARY KEY,
  value      TEXT    NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
