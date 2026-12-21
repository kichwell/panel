#!/bin/bash
# 蓝军本机定时器 —— GitHub Actions 的 cron 在这仓库延迟很大（有时几小时），所以开盘时段由本机每 5 分钟叫醒它。
# 只在周一到周五 09:25–15:10（本机时区）干活，其他时间直接退出。
cd "$(dirname "$0")/.." || exit 0
export PATH=/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin

dow=$(date +%u); hm=$(date +%H%M)
if [ "$dow" -ge 6 ] || [ "$hm" -lt 925 ] || [ "$hm" -gt 1620 ]; then exit 0; fi

LOCK=/tmp/bluearmy.lock
if [ -e "$LOCK" ] && [ $(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || echo 0) )) -lt 240 ]; then exit 0; fi
touch "$LOCK"

python3 -m src.blue >> /tmp/bluearmy.log 2>&1
cp data/blue.json docs/blue.json
git add data/blue.json docs/blue.json
git diff --cached --quiet && exit 0

git -c user.name="blue-army[local]" -c user.email="blue-army@users.noreply.github.com" commit -q -m "blue: $(date '+%Y-%m-%d %H:%M')"
TOKEN=$(python3 -c "import json;print(json.load(open('.secrets/github_token.json'))['access_token'])")
H=$(printf 'x-access-token:%s' "$TOKEN" | base64)
if git -c http.extraHeader="AUTHORIZATION: basic $H" pull --rebase -q origin main 2>>/tmp/bluearmy.log; then
  git -c http.extraHeader="AUTHORIZATION: basic $H" push -q origin main 2>>/tmp/bluearmy.log
else
  # 别的写入者（比如迟到几个小时的 GitHub Actions cron）先推了 → 以远端为底，用新状态重跑一遍再推
  git rebase --abort 2>/dev/null
  git fetch -q origin main
  git reset --hard -q origin/main
  python3 -m src.blue >> /tmp/bluearmy.log 2>&1
  cp data/blue.json docs/blue.json
  git add data/blue.json docs/blue.json
  git diff --cached --quiet || {
    git -c user.name="blue-army[local]" -c user.email="blue-army@users.noreply.github.com" commit -q -m "blue: $(date '+%Y-%m-%d %H:%M')"
    git -c http.extraHeader="AUTHORIZATION: basic $H" push -q origin main 2>>/tmp/bluearmy.log
  }
  echo "$(date '+%F %T') resolved conflict by re-running on remote state" >> /tmp/bluearmy.log
fi
