package app.gurtify;

import android.app.*;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.IBinder;
import android.os.PowerManager;
import java.io.InputStream;
import java.net.URL;

/** Keeps music alive in the background and draws the lock screen controls. */
public class PlayerService extends Service {
    static PlayerService instance;
    static String title = "Gurtify", artist = "", art = "";
    static long duration, position;
    static boolean playing;

    private MediaSession session;
    private PowerManager.WakeLock lock;
    private Bitmap cover;
    private String coverUrl = "";

    @Override
    public void onCreate() {
        instance = this;
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel("player", "Player", NotificationManager.IMPORTANCE_LOW));
        lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gurtify:play");
        lock.setReferenceCounted(false);
        session = new MediaSession(this, "Gurtify");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send("play", 0); }
            @Override public void onPause() { send("pause", 0); }
            @Override public void onSkipToNext() { send("next", 0); }
            @Override public void onSkipToPrevious() { send("prev", 0); }
            @Override public void onSeekTo(long ms) { send("seek", ms / 1000.0); }
        });
        session.setActive(true);
    }

    private static void send(String action, double seconds) {
        if (MainActivity.web != null)
            MainActivity.web.evaluateJavascript("gurtifyControl('" + action + "'," + seconds + ")", null);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? null : intent.getAction();
        if (a != null) send(a, 0);
        refresh();
        return START_NOT_STICKY;
    }

    void refresh() {
        if (!art.equals(coverUrl)) loadCover(art);
        MediaMetadata.Builder m = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, duration);
        Bitmap image = cover != null ? cover : BitmapFactory.decodeResource(getResources(), R.drawable.icon);
        m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, image);
        session.setMetadata(m.build());
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, position, playing ? 1f : 0f)
                .build());

        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "player")
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title)
                .setContentText(artist)
                .setLargeIcon(image)
                .setContentIntent(open)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(playing)
                .addAction(button(android.R.drawable.ic_media_previous, "Previous", "prev"))
                .addAction(button(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        playing ? "Pause" : "Play", playing ? "pause" : "play"))
                .addAction(button(android.R.drawable.ic_media_next, "Next", "next"))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
                .build();
        startForeground(1, n);
        if (playing) lock.acquire(60 * 60 * 1000L);
        else if (lock.isHeld()) lock.release();
    }

    private Notification.Action button(int icon, String label, String action) {
        PendingIntent p = PendingIntent.getService(this, action.hashCode(),
                new Intent(this, PlayerService.class).setAction(action), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, icon), label, p).build();
    }

    private void loadCover(String url) {
        coverUrl = url;
        cover = null;
        if (!url.startsWith("https://")) return;
        new Thread(() -> {
            try (InputStream in = new URL(url).openStream()) {
                Bitmap b = BitmapFactory.decodeStream(in);
                new android.os.Handler(getMainLooper()).post(() -> {
                    if (instance == this && url.equals(coverUrl)) { cover = b; refresh(); }
                });
            } catch (Exception ignored) { }
        }).start();
    }

    @Override
    public void onDestroy() {
        instance = null;
        playing = false;
        if (lock.isHeld()) lock.release();
        session.release();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
