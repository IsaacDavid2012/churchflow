# Git History Purge Guide (Large Binaries & Compromised Dev Secrets)

> **Warning:** This rewrites Git history. Never run on a shared working tree directly — always run on a fresh `--mirror` clone and coordinate with all collaborators to re-clone afterwards.

## 1. Create a Fresh Mirror Clone
```bash
git clone --mirror https://github.com/Creativeclicks811/servesync.git servesync-mirror.git
cd servesync-mirror.git
```

## 2. Install `git-filter-repo`
```bash
pip install git-filter-repo
```

## 3. Purge Large Binaries (~188 MB) from History
```bash
git filter-repo --path ChurchFlow_vs.mp4 --path backend/public/ChurchFlow_vs.mp4 --path churchflow.apk --invert-paths
```

## 4. Force-Push Cleaned History & Re-Clone
```bash
git push --force --all
git push --force --tags
```

All team members must then re-clone (do **not** `git pull` onto old clones):
```bash
rm -rf servesync
git clone https://github.com/Creativeclicks811/servesync.git
```
