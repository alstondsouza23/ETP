# Abhedya risk service

Python 3.11 FastAPI service. Later this will score hazard exposure. Right now it only answers `GET /health`.

pandas, XGBoost, SHAP, and APScheduler are listed in `requirements.txt` because they are the agreed stack. They are not wired into application code yet, and no models are trained.

## Python version

Use 3.11, not the system 3.13 interpreter. This machine has 3.11 at `/opt/homebrew/bin/python3.11`.

## Run

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Health check: http://localhost:8000/health

Run the smoke test:

```bash
pytest
```
