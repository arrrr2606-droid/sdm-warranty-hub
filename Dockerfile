FROM node:22-bookworm-slim

# Устанавливаем poppler-utils (pdftotext/pdftoppm) и tesseract (rus+eng) для разбора PDF и сканов ЭПСМ на Linux
RUN apt-get update && apt-get install -y --no-install-recommends \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-rus \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json server.mjs epsm_parser.mjs ./
COPY public ./public

ENV HOST=0.0.0.0
ENV PORT=3456
ENV AUTH_USER=admin
ENV AUTH_PASS=

VOLUME ["/app/data"]
EXPOSE 3456

CMD ["node", "server.mjs"]
