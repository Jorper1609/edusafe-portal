# Aplicación FastAPI
FROM python:3.11-slim

WORKDIR /app

COPY . /app

RUN pip install --no-cache-dir fastapi uvicorn httpx python-multipart

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8055", "--reload"]

