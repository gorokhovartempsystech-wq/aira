"""Explicit factory for the loopback-only local development launcher."""

import os
from base64 import b64encode
from contextlib import asynccontextmanager
from hmac import compare_digest
from uuid import UUID

from fastapi import Request, Response
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ara import config, db
from ara.app import create_app
from ara.documents.runtime import DocumentRuntime
from ara.models import Project, User

LOCAL_USER_ID = UUID("00000000-0000-4000-8000-000000000001")
LOCAL_PROJECT_ID = UUID("00000000-0000-4000-8000-000000000002")


def create_local_app():
    """Provision only the synthetic local identity at startup, never migrations."""
    if os.environ.get("ARA_ENVIRONMENT") != "local":
        raise config.ConfigurationError("Local document API requires ARA_ENVIRONMENT=local")
    password = config.load_dev_workspace_password().get_secret_value()
    credential = b64encode(b"aira:" + password.encode("ascii"))
    engine = db.create_database_engine(config.load_settings())
    try:
        runtime = DocumentRuntime(
            engine=engine, user_id=LOCAL_USER_ID, project_id=LOCAL_PROJECT_ID, mode="local"
        )
        app = create_app(document_runtime=runtime)
    except Exception:
        engine.dispose()
        raise

    @app.middleware("http")
    async def require_dev_access(request: Request, call_next):
        if request.method == "GET" and request.scope["path"] == "/health":
            return await call_next(request)
        host, port = request.scope.get("server") or (None, None)
        authority = "127.0.0.1" if port == 80 else f"127.0.0.1:{port}"
        headers = request.headers
        if (
            host != "127.0.0.1"
            or request.scope.get("scheme") != "http"
            or headers.getlist("host") != [authority]
            or headers.getlist("origin") not in ([], [f"http://{authority}"])
            or headers.getlist("sec-fetch-site") not in ([], ["same-origin"], ["none"])
        ):
            return Response(status_code=403, headers={"Cache-Control": "no-store"})

        values = headers.getlist("authorization")
        scheme, _, supplied = values[0].partition(" ") if len(values) == 1 else ("", "", "")
        if (
            scheme.lower() != "basic"
            or not supplied.isascii()
            or not compare_digest(supplied.encode("ascii"), credential)
        ):
            return Response(
                status_code=401,
                headers={
                    "WWW-Authenticate": 'Basic realm="AIRA development"',
                    "Cache-Control": "no-store",
                },
            )
        request.scope["headers"] = [
            (name, value) for name, value in request.scope["headers"] if name != b"authorization"
        ]
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @asynccontextmanager
    async def lifespan(app):
        try:
            try:
                with Session(engine) as session, session.begin():
                    session.execute(insert(User).values(id=LOCAL_USER_ID).on_conflict_do_nothing())
                    session.execute(
                        insert(Project)
                        .values(
                            id=LOCAL_PROJECT_ID,
                            owner_id=LOCAL_USER_ID,
                            name="Local development",
                        )
                        .on_conflict_do_nothing()
                    )
                    project = session.get(Project, LOCAL_PROJECT_ID, with_for_update=True)
                    if project.owner_id != LOCAL_USER_ID:
                        raise config.ConfigurationError("Local project ownership conflict")
            except SQLAlchemyError:
                raise config.ConfigurationError(
                    "Unable to initialize local document storage"
                ) from None
            yield
        finally:
            engine.dispose()

    app.router.lifespan_context = lifespan
    return app
