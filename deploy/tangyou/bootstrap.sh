#!/usr/bin/env bash
# Run as root from the first independently verified Tangyou release.
set -Eeuo pipefail
umask 077

config=/etc/tangyou-calendar
base=/opt/tangyou-calendar
state=/var/lib/tangyou-calendar
service=tangyou-calendar
container=tangyou-calendar-db
node_version=v22.23.5
node_sha=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
pg_image=docker.io/library/postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)

fail() { printf 'Tangyou bootstrap: %s\n' "$*" >&2; exit 1; }
(( EUID == 0 )) || fail 'Run from the authorized administrator terminal.'
domain=${1:-}
port=${2:-}
[[ "$domain" =~ ^[a-z0-9]([a-z0-9.-]+)[a-z0-9]$ && "$domain" == *.* && "$domain" != *..* ]] || fail 'Provide the assigned hostname.'
[[ "$port" =~ ^[0-9]{4,5}$ ]] && (( port >= 1024 && port <= 65535 )) || fail 'Provide the checked loopback port.'
[[ "$(uname -m)" == x86_64 ]] || fail 'This runtime is pinned for x86-64.'
[[ -f "$config/signing-public.pem" && ! -L "$config/signing-public.pem" ]] || fail 'Install the independently verified signing public key first.'
cmp -s "$config/signing-public.pem" "$here/signing-public.pem" || fail 'Release public key differs from the trust anchor.'
exec 9>"$config/operation.lock"
flock -n 9 || fail 'Another Tangyou operation is running.'

for dir in "$base" "$state" /var/backups/tangyou-calendar /var/www/tangyou-calendar-acme; do
    [[ ! -L "$dir" ]] || fail "Unexpected linked directory: $dir"
    if [[ -d "$dir" && ! -f "$config/bootstrap-owned" ]]; then
        fail "Directory exists without project ownership record: $dir"
    fi
done
if [[ -f "$config/app.env" ]]; then
    grep -Fxq "PUBLIC_BASE_URL=https://$domain" "$config/app.env" || fail 'Existing domain differs.'
    grep -Fxq "PORT=$port" "$config/app.env" || fail 'Existing port differs.'
else
    [[ -z "$(ss -H -ltn "sport = :$port")" ]] || fail 'Application port is in use.'
fi
available=$(df -Pm /opt | awk 'NR == 2 {print $4}')
(( available >= 11264 )) || fail 'Insufficient space for runtime installation with a 10 GiB reserve.'
[[ "$(awk '/MemAvailable:/ {printf "%d", $2/1024}' /proc/meminfo)" -ge 700 ]] || fail 'Available memory is below the bootstrap budget.'
if ! id "$service" >/dev/null 2>&1; then
    useradd --system --no-create-home --home-dir "$state" --shell /usr/sbin/nologin "$service"
elif [[ ! -f "$config/bootstrap-owned" ]]; then
    fail 'Unexpected existing system user.'
fi
printf '%s\n' "$service" >"$config/bootstrap-owned"

install -d -m 0755 "$base" "$base/releases" /var/www/tangyou-calendar-acme
install -d -m 0750 -o root -g "$service" "$state"
install -d -m 0700 -o "$service" -g "$service" "$state/data" "$state/uploads"
install -d -m 0755 "$state/pg-socket"
install -d -m 0700 /var/backups/tangyou-calendar
if [[ ! -d "$base/node" ]]; then
    runtime=$(mktemp -d "$base/.node.XXXXXXXX")
    trap '[[ "$(realpath -m -- "$runtime")" == "$base"/.node.* ]] && rm -rf -- "$runtime"' EXIT
    curl --fail --silent --show-error --location --proto '=https' --connect-timeout 10 --max-time 240 \
        "https://nodejs.org/dist/$node_version/node-$node_version-linux-x64.tar.xz" -o "$runtime/node.tar.xz"
    printf '%s  %s\n' "$node_sha" "$runtime/node.tar.xz" | sha256sum --check --status || fail 'Node.js checksum mismatch.'
    install -d -m 0755 "$runtime/node"
    tar --extract --xz --file "$runtime/node.tar.xz" --strip-components=1 --no-same-owner --directory "$runtime/node"
    chmod -R a+rX,go-w "$runtime/node"
    "$runtime/node/bin/node" --version | grep -Fx "$node_version"
    mv -T -- "$runtime/node" "$base/node"
fi
actual=$(PATH="$base/node/bin:$PATH" node -p 'process.versions.node')
[[ "$actual" == "${node_version#v}" ]] || fail 'Existing project Node.js differs from the pinned runtime.'

if [[ ! -e "$config/postgres-bootstrap-password" ]]; then
    openssl rand -hex 32 >"$config/postgres-bootstrap-password"
fi
if [[ ! -e "$config/db-app-password" ]]; then
    openssl rand -hex 32 >"$config/db-app-password"
fi
if [[ ! -e "$config/pg_hba.conf" ]]; then
    install -m 0644 "$here/pg_hba.conf" "$config/pg_hba.conf"
fi
if ! docker container inspect "$container" >/dev/null 2>&1; then
    docker image inspect "$pg_image" >/dev/null 2>&1 || docker pull "$pg_image"
    install -d -m 0700 "$state/postgres"
    docker run --detach --pull=never --name "$container" --restart unless-stopped \
        --network none --memory 320m --memory-swap 448m --cpus 0.65 --pids-limit 64 \
        --log-driver local --log-opt max-size=10m --log-opt max-file=3 \
        --security-opt no-new-privileges \
        --mount "type=bind,source=$state/postgres,target=/var/lib/postgresql/data" \
        --mount "type=bind,source=$state/pg-socket,target=/var/run/postgresql" \
        --mount "type=bind,source=$config/pg_hba.conf,target=/etc/tangyou-pg_hba.conf,readonly" \
        --mount "type=bind,source=$config/postgres-bootstrap-password,target=/run/tangyou-pg-password,readonly" \
        --env POSTGRES_PASSWORD_FILE=/run/tangyou-pg-password \
        --env 'POSTGRES_INITDB_ARGS=--auth-local=peer --auth-host=scram-sha-256' \
        "$pg_image" -c listen_addresses= -c unix_socket_directories=/var/run/postgresql -c hba_file=/etc/tangyou-pg_hba.conf \
        -c max_connections=20 -c shared_buffers=48MB -c work_mem=2MB -c maintenance_work_mem=24MB
else
    [[ "$(docker inspect --format '{{.HostConfig.NetworkMode}} {{.Config.Image}}' "$container")" == "none $pg_image" ]] || fail 'Unexpected existing project database container.'
    [[ "$(docker inspect --format '{{.State.Running}}' "$container")" == true ]] || docker start "$container"
fi

if [[ ! -e "$config/app.env" ]]; then
    {
        printf 'NODE_ENV=production\nTANGYOU_PRODUCTION=true\nSITE_NAME=糖友日历\n'
        printf 'HOST=127.0.0.1\nPORT=%s\nPUBLIC_BASE_URL=https://%s\n' "$port" "$domain"
        printf 'USE_HTTPS=false\nTRUST_PROXY=loopback\nREGISTRATION_OPEN=false\nICS_ALLOW_PRIVATE_NETWORK=false\n'
        printf 'DB_POOL_MAX=5\nDB_SOCKET_DIR=%s/pg-socket\n' "$state"
        printf 'DATABASE_URL=postgres://tangyou_calendar:%s@localhost/tangyou_calendar\n' "$(<"$config/db-app-password")"
        printf 'SESSION_SECRET=%s\nMAIL_FROM_NAME=糖友日历\n' "$(openssl rand -hex 48)"
    } >"$config/app.env"
fi
install -m 0755 "$here/tangyouctl" /usr/local/sbin/tangyouctl
install -m 0644 "$here/tangyou-calendar.service" "$here/tangyou-calendar-backup.service" "$here/tangyou-calendar-backup.timer" /etc/systemd/system/
install -d -m 0755 /etc/systemd/journald@tangyou-calendar.conf.d
install -m 0644 "$here/journald.conf" /etc/systemd/journald@tangyou-calendar.conf.d/limits.conf
systemd-analyze verify /etc/systemd/system/tangyou-calendar*.service /etc/systemd/system/tangyou-calendar-backup.timer
systemctl daemon-reload
flock -u 9
/usr/local/sbin/tangyouctl db-init
printf 'Tangyou runtime ready at %s.\n' "$base"
