"""Health check endpoint."""

from fastapi import APIRouter, Request
from app.config import settings

router = APIRouter()


@router.get("/healthz", summary="Health check")
def health_check(request: Request) -> dict[str, str]:
    """Report backend health and the running API version."""
    return {
        "status": "ok",
        "env": settings.sentinellai_env,
        "version": request.app.version,
    }
