package io.github.aradziev.workout;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.media.*;
import android.os.*;
import android.util.Log;

/** One rest at a time: counts down in a notification, then beeps and vibrates whatever is on screen. */
public class RestService extends Service {
  private static final String TAG = "Rest", COUNT = "countdown", OVER = "over";
  private static final int ID = 1;
  private static RestService live;
  private final Handler h = new Handler(Looper.getMainLooper());
  private PowerManager.WakeLock wake;
  private AudioTrack track;
  private AudioFocusRequest focus;
  private long endAt;
  private boolean ringing;

  /** From the page: a new end time, or 0 / a past time for no rest. */
  static void set(Context c, long at) {
    if (live != null && live.endAt == at) return;
    if (at > System.currentTimeMillis()) c.startForegroundService(new Intent(c, RestService.class).putExtra("endAt", at));
    else if (live != null) live.finish(false);
  }

  @Override public IBinder onBind(Intent i) { return null; }
  @Override public void onCreate() {
    live = this;
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel(COUNT, "Rest countdown", NotificationManager.IMPORTANCE_LOW));
    NotificationChannel o = new NotificationChannel(OVER, "Rest over", NotificationManager.IMPORTANCE_HIGH);
    o.setSound(null, null); o.enableVibration(false); // this service makes the sound and vibration itself
    nm.createNotificationChannel(o);
    wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "workout:rest");
    wake.setReferenceCounted(false);
  }

  @Override public int onStartCommand(Intent i, int flags, int id) {
    long at = i.getLongExtra("endAt", 0);
    boolean backup = i.getBooleanExtra("backup", false);
    if (backup && ringing) return START_NOT_STICKY;
    silence(); h.removeCallbacksAndMessages(null);
    endAt = at;
    startForeground(ID, countdown(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
    long left = Math.max(0, endAt - System.currentTimeMillis());
    wake.acquire(left + 30_000);
    if (left > 0) alarm(true);
    // The sound starts a second early with silence, so headphones are awake for the first beep.
    double lead = Math.min(1000, left) / 1000.0;
    h.postDelayed(() -> beep(lead), left - (long) (lead * 1000));
    h.postDelayed(this::ring, left);
    Log.i(TAG, "scheduled in " + left + " ms backup=" + backup);
    return START_NOT_STICKY;
  }

  /** Second line of defence if Android kills the app mid-rest. */
  private void alarm(boolean on) {
    PendingIntent p = PendingIntent.getForegroundService(this, 0, new Intent(this, RestService.class).putExtra("endAt", endAt).putExtra("backup", true),
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    AlarmManager am = getSystemService(AlarmManager.class);
    if (on) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAt + 1000, p); else am.cancel(p);
  }

  private void ring() {
    alarm(false);
    ringing = true;
    boolean seen = MainActivity.visible && getSystemService(PowerManager.class).isInteractive();
    getSystemService(NotificationManager.class).notify(ID, over(seen, 0));
    Vibrator vib = getSystemService(VibratorManager.class).getDefaultVibrator();
    long[] t = new long[18]; int[] a = new int[18]; // buzzes in time with the nine beeps
    for (int k = 0; k < 9; k++) { t[2 * k] = k == 0 ? 0 : k % 3 == 0 ? 1000 : 50; t[2 * k + 1] = 300; a[2 * k + 1] = 255; }
    vib.vibrate(VibrationEffect.createWaveform(t, a, -1), VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
    AudioAttributes at = media();
    focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(at).build();
    Log.i(TAG, "focus=" + getSystemService(AudioManager.class).requestAudioFocus(focus));
    Log.i(TAG, "ring late=" + (System.currentTimeMillis() - endAt) + " ms seen=" + seen + " track=" + track.getPlayState());
    h.postDelayed(() -> { Log.i(TAG, "played " + track.getPlaybackHeadPosition() + " frames"); finish(!seen); }, 6500); // sets end at 5 s; the rest covers Bluetooth delay
  }

  /** The web app's sound: three 880 Hz beeps, looped three times a second apart. Media volume. */
  private void beep(double lead) {
    final int rate = 44100, n = (int) ((lead + 5.1) * rate);
    short[] pcm = new short[n];
    for (int i = 0; i < n; i++) {
      double s = i / (double) rate - lead, t = s % 2, u = t % .35;
      if (s >= 0 && t < 1.05 && u < .3) pcm[i] = (short) (32767 * .3 * Math.pow(.001 / .3, Math.min(1, u / .25)) * Math.sin(2 * Math.PI * 880 * u));
    }
    track = new AudioTrack.Builder().setAudioAttributes(media()).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(n * 2)
      .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).build();
    track.write(pcm, 0, n);
    track.play();
  }

  private static AudioAttributes media() {
    return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
  }

  private void silence() {
    ringing = false;
    getSystemService(VibratorManager.class).cancel();
    if (track != null) { track.release(); track = null; }
    if (focus != null) { getSystemService(AudioManager.class).abandonAudioFocusRequest(focus); focus = null; }
  }

  private void finish(boolean keepNote) {
    Log.i(TAG, "finish keep=" + keepNote);
    h.removeCallbacksAndMessages(null);
    silence(); alarm(false);
    stopForeground(STOP_FOREGROUND_REMOVE);
    if (keepNote) getSystemService(NotificationManager.class).notify(ID + 1, over(true, 4000)); // up for about 10 s in all
    if (wake.isHeld()) wake.release();
    live = null;
    stopSelf();
  }
  @Override public void onDestroy() { if (live == this) live = null; }

  private Notification.Builder note(String channel) {
    return new Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_rest).setColor(0xffd6b26c)
      .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
  }
  private Notification countdown() {
    Bundle live = new Bundle(); live.putBoolean("android.requestPromotedOngoing", true); // Android 16+: countdown chip in the status bar
    return note(COUNT).setContentTitle("Resting").setOngoing(true).setWhen(endAt).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
      .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE).addExtras(live).build();
  }
  private Notification over(boolean calm, long clearAfter) {
    Notification.Builder b = note(calm ? COUNT : OVER).setContentTitle("Rest over — lift!").setContentText("Your rest timer is done.")
      .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(true);
    if (clearAfter > 0) b.setTimeoutAfter(clearAfter);
    return b.build();
  }
}
