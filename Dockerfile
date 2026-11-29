FROM golang:1.25-alpine AS build
WORKDIR /src
COPY backend/go.mod backend/go.sum ./backend/
COPY frontend/go.mod ./frontend/
COPY database/go.mod ./database/
RUN go -C backend mod download
COPY backend/cmd/server ./backend/cmd/server
COPY backend/cmd/db ./backend/cmd/db
COPY backend/cmd/bot ./backend/cmd/bot
COPY backend/cmd/workout-worker ./backend/cmd/workout-worker
COPY backend/internal ./backend/internal
COPY backend/config ./backend/config
COPY frontend ./frontend
COPY database ./database
ENV CGO_ENABLED=0
RUN go -C backend build -trimpath -ldflags="-s -w" -o /rhythm ./cmd/server \
    && go -C backend build -trimpath -ldflags="-s -w" -o /rhythm-bot ./cmd/bot \
    && go -C backend build -trimpath -ldflags="-s -w" -o /rhythm-db ./cmd/db \
    && go -C backend build -trimpath -ldflags="-s -w" -o /rhythm-workout-worker ./cmd/workout-worker \
    && mkdir -m 700 /data

FROM scratch
COPY --from=build /rhythm /rhythm
COPY --from=build /rhythm-db /rhythm-db
COPY --from=build /rhythm-bot /rhythm-bot
COPY --from=build /rhythm-workout-worker /rhythm-workout-worker
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build --chown=10001:10001 /data /data
COPY deploy/docker-app.yml /etc/rhythm/app.yml
USER 10001:10001
ENV RHYTHM_CONFIG=/etc/rhythm/app.yml
EXPOSE 8080
ENTRYPOINT ["/rhythm"]
