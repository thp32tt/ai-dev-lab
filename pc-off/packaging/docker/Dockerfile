FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PCOFF_DB=/data/pcoff.sqlite3
RUN groupadd --gid 10001 pcoff && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin pcoff && install -d -m 0700 -o 10001 -g 10001 /data
WORKDIR /app
COPY packaging/wheels /tmp/deps/wheels
COPY packaging/requirements.lock /tmp/deps/requirements.lock
RUN python -m pip install --no-cache-dir --no-index --find-links=/tmp/deps/wheels --require-hashes -r /tmp/deps/requirements.lock
COPY server/ ./
COPY packaging/ops/db_snapshot.py /app/ops/db_snapshot.py
USER 10001:10001
EXPOSE 8080
CMD ["waitress-serve","--listen=0.0.0.0:8080","--threads=4","--max-request-body-size=65536","--call","pcoff_api:create_app"]
