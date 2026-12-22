using OpenCapsule.Common;

namespace OpenCapsule.Service;

/// <summary>Hourly (default) / daily / weekly schedule. Catches up after sleep or a switched-off PC:
/// when the next backup is due, it runs at the next check (every 30 s). After a failed or interrupted
/// backup it tries again after 10 minutes.</summary>
public sealed class Scheduler : BackgroundService
{
    readonly Engine _e;
    public Scheduler(Engine e) => _e = e;

    static TimeSpan Interval(Frequency f) => f switch
    {
        Frequency.Hourly => TimeSpan.FromHours(1),
        Frequency.Daily => TimeSpan.FromDays(1),
        Frequency.Weekly => TimeSpan.FromDays(7),
        _ => TimeSpan.MaxValue,
    };

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        _e.Log("service started");
        await Task.Delay(TimeSpan.FromSeconds(20), stop);    // let the network come up after a start
        while (!stop.IsCancellationRequested)
        {
            try { Tick(); } catch (Exception ex) { _e.Log("scheduler: " + ex.Message); }
            await Task.Delay(TimeSpan.FromSeconds(30), stop);
        }
    }

    DateTime _lastBoxCheck = DateTime.MinValue;

    void Tick()
    {
        var s = _e.Settings;
        _e.Refresh();
        // connected or not, for the window and the tray (quick check once a minute, not during a backup)
        if (s.Configured && !_e.Busy && AppSettings.TestRepo == null && DateTime.Now - _lastBoxCheck > TimeSpan.FromMinutes(1))
        { _lastBoxCheck = DateTime.Now; _e.Status.BoxConnected = Box.Reachable(s.BoxHost, 445, 1500, 1); }
        if (s.Configured && !s.FirstBackupConfirmed) { _e.Status.NextBackup = null; return; }   // waits for the summary (or Back up now)
        if (!s.Configured || !s.Automatic || s.Paused || s.Frequency == Frequency.Manual || _e.Busy) { _e.Status.NextBackup = null; return; }
        var h = _e.History();
        var lastOk = h.LastOrDefault(x => x.Result == "ok" && x.Kind != "wholepc")?.End;
        var last = h.LastOrDefault();
        DateTime next = lastOk == null ? DateTime.Now : lastOk.Value + Interval(s.Frequency);
        // stopped by the user: wait the full interval from the stop (a weekly backup waits a week), never restart at once
        var lastFolders = h.LastOrDefault(x => x.Kind != "wholepc");
        if (lastFolders != null && lastFolders.Result == "stopped")
        {
            var after = lastFolders.End + Interval(s.Frequency);
            if (after > next) next = after;
        }
        if (last != null && last.Result == "failed")
            next = last.End.AddMinutes(10);                  // other errors: try again after 10 minutes
        if (lastFolders != null && lastFolders.Result == "interrupted")
        {
            // like Time Machine: the connection broke, so wait for the box and continue as soon as it is back
            // (also at a new address); checked every 30 s, no backup attempts while it is away
            _e.Status.NextBackup = null;
            if (s.SkipUntil != null && s.SkipUntil > DateTime.Now) return;
            if (!_e.BoxBack()) { _e.Status.Message = "Waiting for your box to be back on the network. The backup continues by itself."; return; }
            if (!s.OnBattery && Engine.OnBattery()) { _e.Status.Message = "On battery: the backup waits for power."; return; }
            _e.TryStartBackup("the box is back");
            return;
        }
        if (s.SkipUntil != null && s.SkipUntil > next) next = s.SkipUntil.Value;
        _e.Status.NextBackup = next;
        // whole PC: daily (default); runs when no folder backup is due, catches up after the PC was off
        DateTime? nextWp = null;
        if (s.WholePc)
        {
            var lastWp = h.LastOrDefault(x => x.Result == "ok" && x.Kind == "wholepc")?.End;
            nextWp = lastWp == null ? DateTime.Now : lastWp.Value.AddDays(Math.Max(1, s.WholePcDays));
            var lastWpAny = h.LastOrDefault(x => x.Kind == "wholepc");
            if (lastWpAny != null && lastWpAny.Result == "stopped" && lastWpAny.End.AddDays(Math.Max(1, s.WholePcDays)) > nextWp)
                nextWp = lastWpAny.End.AddDays(Math.Max(1, s.WholePcDays));
            var lastWpTry = h.LastOrDefault(x => x.Kind == "wholepc");
            if (lastWpTry != null && lastWpTry.Result == "failed" && lastWpTry.End.AddMinutes(30) > nextWp) nextWp = lastWpTry.End.AddMinutes(30);
        }
        _e.Status.NextWholePc = nextWp;
        if (DateTime.Now < next)
        {
            if (nextWp != null && DateTime.Now >= nextWp && (s.OnBattery || !Engine.OnBattery())) _e.TryStartBackup("whole PC, scheduled", wholePc: true);
            return;
        }
        if (!s.OnBattery && Engine.OnBattery()) { _e.Status.Message = "On battery: the backup waits for power."; return; }
        _e.TryStartBackup("scheduled");
    }
}
