from pathlib import Path
import json
import plistlib
import shutil
import subprocess

root = Path(__file__).resolve().parent.parent
app = Path.home() / 'Desktop' / '线条小狗 Demo.app'
identifier = 'local.line-puppy.demo-launcher'
plist_path = app / 'Contents/Info.plist'
if app.exists():
    if not plist_path.exists() or plistlib.loads(plist_path.read_bytes()).get('CFBundleIdentifier') != identifier:
        raise SystemExit('同名桌面应用不是这个 Demo 的启动器，已保留原文件。')
(app / 'Contents/MacOS').mkdir(parents=True, exist_ok=True)
(app / 'Contents/Resources').mkdir(exist_ok=True)
plist_path.write_bytes(plistlib.dumps({
    'CFBundleName': '线条小狗 Demo',
    'CFBundleDisplayName': '线条小狗 Demo',
    'CFBundleIdentifier': identifier,
    'CFBundleVersion': '3',
    'CFBundleInfoDictionaryVersion': '6.0',
    'CFBundlePackageType': 'APPL',
    'CFBundleExecutable': 'open-demo',
    'LSUIElement': True,
    'NSHighResolutionCapable': True,
}))
binary = app / 'Contents/MacOS/open-demo'
subprocess.run([
    '/usr/bin/clang', '-O2', '-fobjc-arc', '-framework', 'Cocoa',
    '-DDEMO_ROOT=' + json.dumps(str(root), ensure_ascii=False),
    str(root / 'scripts/demo-launcher.m'), '-o', str(binary),
], check=True)
icon = root / 'dist/mac-arm64/Line Puppy Studio.app/Contents/Resources/icon.icns'
if icon.exists():
    shutil.copy2(icon, app / 'Contents/Resources/icon.icns')
    data = plistlib.loads(plist_path.read_bytes())
    data['CFBundleIconFile'] = 'icon.icns'
    plist_path.write_bytes(plistlib.dumps(data))
subprocess.run(['/usr/bin/codesign', '--force', '--sign', '-', str(app)], check=True)
old = Path.home() / 'Desktop' / '线条小狗 Demo.command'
if old.is_symlink() and old.resolve() == root / '打开小狗 Demo.command':
    old.unlink()
app.touch()
subprocess.run([str(binary), '--check'], check=True)
print(app)
