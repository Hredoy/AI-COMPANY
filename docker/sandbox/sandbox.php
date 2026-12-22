<?php

// The loop runs as root with almost no rights. Submitted code runs as "nobody", which cannot
// open the job folder, signal this loop or change anything outside /tmp.
const AS_NOBODY = ['setpriv', '--reuid=65534', '--regid=65534', '--clear-groups', '--no-new-privs'];

/** Processes of "nobody" that are still alive (zombies are dead and only wait to be reaped). */
function survivors(): int
{
    $alive = 0;
    foreach (glob('/proc/[0-9]*/status') as $file) {
        $status = (string) @file_get_contents($file);
        $alive += preg_match('/^Uid:\s+65534\s/m', $status) && ! preg_match('/^State:\s+Z/m', $status);
    }

    return $alive;
}

/**
 * Kills every process of the job. Only our effective uid becomes "nobody": real and saved stay root,
 * so the job can neither stop nor kill this loop while it does so.
 */
function kill_job(): void
{
    for ($try = 0; $try < 50; $try++) {
        if (! posix_seteuid(65534)) {
            break;
        }
        posix_kill(-1, 9);
        posix_seteuid(0);
        usleep(20000);
        if (! survivors()) {
            return;
        }
    }
    // Something would not die: restart the whole container (compose brings it back).
    fwrite(STDERR, "could not clear the last job, restarting\n");
    exit(1);
}

/**
 * Output goes to a file, not a pipe: a background child holding a pipe would hang this loop.
 * The deadline is kept here too, because the job can stop or kill its own "timeout" process.
 */
function sh(array $command, string $cwd = '/'): array
{
    $env = ['PATH' => '/usr/local/bin:/usr/bin:/bin', 'HOME' => '/tmp'];
    $log = tempnam('/tmp', 'log');
    $process = proc_open($command, [['file', '/dev/null', 'r'], ['file', $log, 'w'], ['redirect', 1]], $pipes, $cwd, $env);
    $deadline = microtime(true) + 22;
    while (($status = proc_get_status($process))['running']) {
        if (microtime(true) > $deadline) {
            kill_job();
            $deadline += 1;
        }
        usleep(50000);
    }
    proc_close($process);
    $output = (string) file_get_contents($log, false, null, 0, 20000);
    unlink($log);

    return [$status['signaled'] ? 137 : $status['exitcode'], $output];
}

/** Nothing of one job survives into the next: no processes, no files. */
function clean(): void
{
    kill_job();
    sh([...AS_NOBODY, 'sh', '-c', 'chmod -R u+rwx /tmp/* /tmp/.* /dev/shm/* 2>/dev/null; find /tmp /dev/shm /dev/mqueue -mindepth 1 -delete 2>/dev/null; ipcrm --all 2>/dev/null']);
}

$run = ['php' => ['php'], 'python' => ['python3'], 'node' => ['node']];
umask(0022);

while (true) {
    foreach (glob('/jobs/in/*.json') as $file) {
        $job = json_decode((string) file_get_contents($file), true);
        unlink($file);
        $id = basename($file, '.json');
        clean();
        $interpreter = $run[$job['language'] ?? ''] ?? null;
        if (! $interpreter) {
            $result = ['ok' => false, 'output' => 'Unknown language.'];
        } else {
            file_put_contents('/tmp/main', (string) ($job['code'] ?? ''));
            [$exit, $output] = sh([...AS_NOBODY, 'prlimit', '--nproc=40:40', 'timeout', '--signal=KILL', '20', ...$interpreter, '/tmp/main'], '/tmp');
            $result = ['ok' => $exit === 0, 'output' => $exit === 137 ? "$output\n(stopped: time or memory limit)" : $output];
        }
        clean();
        $out = "/jobs/out/$id";
        file_put_contents("$out.tmp", json_encode($result, JSON_INVALID_UTF8_SUBSTITUTE));
        chmod("$out.tmp", 0640);
        rename("$out.tmp", "$out.json");
    }
    usleep(200000);
}
