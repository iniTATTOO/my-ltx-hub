cd E:\git\my-ltx-hub
& "C:\Users\Administrator\python-sdk\python3.13.2\python.exe" scripts\fill_javdb_gaps.py --limit 2400 --budget 7200 --gap 0.8 *> "data\javdb_nightly_$(Get-Date -Format yyyyMMdd_HHmmss).log"
