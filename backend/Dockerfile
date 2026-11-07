FROM golang:1.26.3-alpine AS builder

WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/qiongzhitang .

FROM alpine:3.23

RUN apk add --no-cache ca-certificates tzdata ffmpeg \
    && addgroup -S app \
    && adduser -S -G app app
WORKDIR /app
COPY --from=builder /out/qiongzhitang ./qiongzhitang
COPY backend/migrations ./migrations
RUN mkdir -p /data/workspace /data/workflow /data/assets /data/users /data/content \
    && touch /data/known_hosts \
    && chown -R app:app /app /data

USER app
EXPOSE 8080
ENTRYPOINT ["/app/qiongzhitang"]
