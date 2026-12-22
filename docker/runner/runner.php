<?php

// Asks Laravel for one job, runs it, reports back. No database, one job at a time.
require __DIR__.'/lib.php';

$base = rtrim(getenv('APP_URL'), '/').'/runner';
$token = getenv('RUNNER_TOKEN');

function post(string $url, string $token, array $body): ?array
{
    $curl = curl_init($url);
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json', "Authorization: Bearer $token"],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
    ]);
    $response = curl_exec($curl);
    $code = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    if ($response === false || $code >= 300) {
        fwrite(STDERR, "request to $url failed: $code ".curl_error($curl)."\n");

        return null;
    }

    return json_decode($response, true) ?? [];
}

$drivers = ['codex' => new CodexDriver, 'claude' => new ClaudeDriver];

while (true) {
    $job = post("$base/claim", $token, []);
    if (! $job) {
        usleep(500000);

        continue;
    }
    $url = "$base/w/{$job['workspace']}/runs/{$job['id']}";
    $dir = sys_get_temp_dir()."/run-{$job['id']}";
    @mkdir($dir);

    // Profile names come from the app; refuse anything that is not a plain folder name.
    $driver = $drivers[$job['provider']] ?? null;
    $profile = "/profiles/{$job['profile']}";
    if (! $driver || ! preg_match('/^[a-z0-9-]+$/', $job['profile'])) {
        post("$url/finish", $token, ['ok' => false, 'error' => 'Unknown provider or profile.']);

        continue;
    }
    @mkdir($profile, 0700);

    // A clean environment: the CLI never sees RUNNER_TOKEN.
    $env = ['PATH' => getenv('PATH'), 'HOME' => '/home/node', 'TERM' => 'dumb'] + $driver->env($profile);
    $misses = 0;
    [$lines, $exit, $stopped] = execute($driver->command($job, $dir), $env, $dir, $job['prompt'],
        function (array $batch) use ($url, $token, &$misses) {
            $reply = post("$url/events", $token, ['lines' => $batch]);
            $misses = $reply === null ? $misses + 1 : 0;

            // If Laravel is gone for a while, do not keep working unwatched.
            return ($reply['stop'] ?? false) || $misses >= 30;
        });

    $result = ['stopped' => $stopped] + $driver->result($lines, $dir, $exit);
    for ($try = 0; $try < 5 && post("$url/finish", $token, $result) === null; $try++) {
        sleep(5);
    }
    array_map('unlink', glob("$dir/*"));
    @rmdir($dir);
}
