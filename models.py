"""SQLAlchemy 데이터 모델 (models.py).

회원(User) 기준으로 모든 데이터가 user_id로 분리된다.
SQLite 기본, DATABASE_URL을 넣으면 PostgreSQL로 그대로 전환된다.
"""
from __future__ import annotations

from datetime import datetime, timezone

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event
from sqlalchemy.engine import Engine

db = SQLAlchemy()


@event.listens_for(Engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
    """SQLite는 기본적으로 외래키(FK) 제약을 끄고 시작한다.
    ON DELETE CASCADE(회원 탈퇴 시 연관 데이터 삭제)가 실제로 동작하도록 PRAGMA를 켠다.
    PostgreSQL 연결에는 적용하지 않는다.
    """
    if type(dbapi_connection).__module__.startswith("sqlite3"):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    provider = db.Column(db.String(20), nullable=False, index=True)  # google | naver
    provider_user_id = db.Column(db.String(191), nullable=False, index=True)
    email = db.Column(db.String(255), nullable=True)
    name = db.Column(db.String(120), nullable=False, default="")
    nickname = db.Column(db.String(120), nullable=True)
    profile_image = db.Column(db.String(500), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    last_login_at = db.Column(db.DateTime(timezone=True), nullable=True)

    __table_args__ = (
        db.UniqueConstraint("provider", "provider_user_id", name="uq_user_provider_uid"),
    )

    conversations = db.relationship("Conversation", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    favorites = db.relationship("Favorite", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    schedules = db.relationship("Schedule", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    uploads = db.relationship("UploadedImage", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    photo_analyses = db.relationship("PhotoAnalysis", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "provider": self.provider,
            "providerLabel": "Google" if self.provider == "google" else "네이버",
            "email": self.email,
            "name": self.name or "농부 친구",
            "nickname": self.nickname,
            "profileImage": self.profile_image,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Conversation(db.Model):
    __tablename__ = "conversations"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = db.Column(db.String(200), nullable=False, default="새 대화")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    user = db.relationship("User", back_populates="conversations")
    messages = db.relationship(
        "Message",
        back_populates="conversation",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Message.id",
    )

    def to_dict(self, with_messages: bool = False) -> dict:
        data = {
            "id": self.id,
            "title": self.title,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
            "messageCount": len(self.messages) if with_messages else None,
        }
        if with_messages:
            data["messages"] = [m.to_dict() for m in self.messages]
        return data


class Message(db.Model):
    __tablename__ = "messages"

    id = db.Column(db.Integer, primary_key=True)
    conversation_id = db.Column(
        db.Integer, db.ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role = db.Column(db.String(16), nullable=False)  # user | assistant
    content = db.Column(db.Text, nullable=False, default="")
    upload_id = db.Column(db.Integer, db.ForeignKey("uploaded_images.id", ondelete="SET NULL"), nullable=True)
    model = db.Column(db.String(80), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    conversation = db.relationship("Conversation", back_populates="messages")
    upload = db.relationship("UploadedImage")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "role": self.role,
            "content": self.content,
            "imageUrl": self.upload.url if self.upload else None,
            "model": self.model,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class UploadedImage(db.Model):
    __tablename__ = "uploaded_images"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    stored_name = db.Column(db.String(255), nullable=False)
    original_name = db.Column(db.String(255), nullable=False, default="")
    mime = db.Column(db.String(60), nullable=False)
    size = db.Column(db.Integer, nullable=False, default=0)
    purpose = db.Column(db.String(20), nullable=False, default="chat")  # chat | photo
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    user = db.relationship("User", back_populates="uploads")

    @property
    def url(self) -> str:
        return f"/uploads/{self.stored_name}"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "url": self.url,
            "originalName": self.original_name,
            "mime": self.mime,
            "size": self.size,
            "purpose": self.purpose,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Favorite(db.Model):
    __tablename__ = "favorites"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    item_type = db.Column(db.String(20), nullable=False)  # crop | smartfarm | machinery | glossary
    item_id = db.Column(db.String(80), nullable=False)
    title = db.Column(db.String(200), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    user = db.relationship("User", back_populates="favorites")

    __table_args__ = (
        db.UniqueConstraint("user_id", "item_type", "item_id", name="uq_favorite_user_item"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "itemType": self.item_type,
            "itemId": self.item_id,
            "title": self.title,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class Schedule(db.Model):
    __tablename__ = "schedules"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = db.Column(db.String(200), nullable=False)
    crop = db.Column(db.String(80), nullable=True)
    region = db.Column(db.String(80), nullable=True)
    date = db.Column(db.Date, nullable=False)
    memo = db.Column(db.Text, nullable=True)
    done = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    user = db.relationship("User", back_populates="schedules")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "crop": self.crop,
            "region": self.region,
            "date": self.date.isoformat() if self.date else None,
            "memo": self.memo,
            "done": bool(self.done),
        }


class PhotoAnalysis(db.Model):
    __tablename__ = "photo_analyses"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    upload_id = db.Column(db.Integer, db.ForeignKey("uploaded_images.id", ondelete="SET NULL"), nullable=True)
    question = db.Column(db.Text, nullable=True)
    result = db.Column(db.Text, nullable=False)
    provider = db.Column(db.String(20), nullable=True)
    model = db.Column(db.String(80), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)

    user = db.relationship("User", back_populates="photo_analyses")
    upload = db.relationship("UploadedImage")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "imageUrl": self.upload.url if self.upload else None,
            "question": self.question,
            "result": self.result,
            "provider": self.provider,
            "model": self.model,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }
