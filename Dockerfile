# Etapa 1: Compilación de Tailwind CSS
FROM node:22-alpine AS tailwind

WORKDIR /build

RUN npm init -y && npm install tailwindcss @tailwindcss/cli

COPY tailwind.css ./tailwind.css
COPY static/index.html ./static/index.html

RUN npx @tailwindcss/cli -i ./tailwind.css -o ./output.css --minify


# Etapa 2: Aplicación FastAPI
FROM python:3.11-slim

WORKDIR /app

COPY . /app

COPY --from=tailwind /build/output.css /app/static/output.css

RUN pip install --no-cache-dir fastapi uvicorn httpx python-multipart

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8055", "--reload"]

