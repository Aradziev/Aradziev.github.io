"""Drives the real app on an emulator: rest ending on screen, in another app, screen off, app killed, stopped, reset."""
import subprocess, time, re, os, xml.etree.ElementTree as ET
os.makedirs('out', exist_ok=True); PK = 'io.github.aradziev.workout'
def sh(c): return subprocess.run(['adb', 'shell', c], capture_output=True, text=True, timeout=90).stdout
def shot(n): open(f'out/{n}.png', 'wb').write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True, timeout=60).stdout)
def nodes():
    for _ in range(6):
        sh('uiautomator dump /sdcard/u.xml'); x = sh('cat /sdcard/u.xml')
        try: return list(ET.fromstring(x[x.index('<?xml'):]).iter('node'))
        except Exception: time.sleep(1)
    return []
def tap(pred, tries=10):
    for _ in range(tries):
        for n in nodes():
            t = (n.get('text') or '') + '|' + (n.get('content-desc') or '') + '|' + (n.get('resource-id') or '')
            if pred(t):
                a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
                if c > a and d > b: sh(f'input tap {(a+c)//2} {(b+d)//2}'); return t
        time.sleep(1)
    print('NOT FOUND'); shot('notfound'); return None
def log(): return sh('logcat -d -v time -s Rest:*').strip()
def clear(): sh('logcat -c')
def go(): print('tap', tap(lambda t: t.endswith('|tgo') or t.startswith('Start|') or t.startswith('Reset|')))
def vib(): print('\n'.join(l.strip()[:260] for l in sh('dumpsys vibrator_manager').splitlines() if PK in l)[-900:])
def note(): print('notes:', re.findall(r'android\.title=String \(([^)]*)\)', sh('dumpsys notification --noredact').split('Notification List')[-1].split('mSoundNotification')[0])[:8])
sh('settings put system screen_off_timeout 1800000')
print(sh('dumpsys package com.google.android.webview | grep versionName'))
sh(f'am start -n {PK}/.MainActivity'); time.sleep(25); shot('0_permission')
tap(lambda t: t.startswith('Allow|'), 4); time.sleep(5); shot('1_home')
for _ in range(1): sh('input swipe 500 1500 500 900 300'); time.sleep(2)
tap(lambda t: 'tdisp' in t or 'tap to change' in t); time.sleep(1); sh('input text 15'); sh('input keyevent 66'); time.sleep(1)
shot('2_timer')
print('== on screen'); clear(); go(); time.sleep(3); shot('3_running'); note(); time.sleep(20); print(log()); vib()
print('== reset'); go(); time.sleep(2); clear(); go(); time.sleep(3); go(); time.sleep(16); print(log())
print('== another app'); clear(); go(); sh('input keyevent 3'); time.sleep(4); shot('4_home_chip'); sh('cmd statusbar expand-notifications'); time.sleep(2); shot('5_shade'); sh('cmd statusbar collapse'); time.sleep(8)
for k in range(3): shot(f'6_over_{k}'); time.sleep(1)
note(); time.sleep(4); print(log()); vib(); time.sleep(8); note()
print('== screen off'); sh(f'am start -n {PK}/.MainActivity'); time.sleep(3); go(); time.sleep(2); clear(); go(); sh('input keyevent 223'); time.sleep(22); print(log()); vib(); sh('input keyevent 224'); sh('wm dismiss-keyguard')
print('== killed mid-rest'); time.sleep(2); sh(f'am start -n {PK}/.MainActivity'); time.sleep(3); go(); time.sleep(2); clear(); go(); sh('input keyevent 3'); time.sleep(2); sh(f'su 0 kill -9 $(pidof {PK})'); time.sleep(20); print(log()); vib()
def untilring():
    for _ in range(90):
        if 'ring late' in log(): return
        time.sleep(.3)
print('== taps do not stop it'); sh(f'am start -n {PK}/.MainActivity'); time.sleep(12); sh('input swipe 500 1500 500 900 300'); time.sleep(2); go(); time.sleep(2); clear(); go(); untilring()
sh('input tap 30 1200'); time.sleep(1); sh('input tap 30 1200'); time.sleep(8); print(log()); vib()
print('== opening the app does not stop it'); go(); time.sleep(2); clear(); go(); sh('input keyevent 3'); untilring(); sh(f'am start -n {PK}/.MainActivity'); time.sleep(8); print(log()); vib()
print('== Reset stops it'); go(); time.sleep(2); clear(); go(); print('wait', tap(lambda t: 'nothing' in t, 1)); untilring()
b = [n for n in nodes() if (n.get('resource-id') or '') == 'tgo']; print('reset', len(b), tap(lambda t: t.endswith('|tgo'), 1)); time.sleep(8); print(log()); vib()
print('== backup save and import')
def find(name):
    for _ in range(25):
        for n in nodes():
            if n.get('text') == name:
                a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
                if d - b > 40 and 200 < (b + d) // 2 < 2250: sh(f'input tap {(a+c)//2} {(b+d)//2}'); return True
        sh('input swipe 30 1900 30 700 250'); time.sleep(1)
    return False
print('download', find('Download backup')); time.sleep(3); shot('7_backup'); print(sh('ls -l /sdcard/Download; head -c 200 /sdcard/Download/*'))
print('import', find('Import from file')); time.sleep(4); shot('8_import'); print('focus', sh('dumpsys window | grep mCurrentFocus')); print('picked', tap(lambda t: 'workout-backup' in t, 4)); time.sleep(4); shot('9_imported')
print('== crashes'); print(sh('logcat -d -b crash')[-3000:])
