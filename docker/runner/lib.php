<?php

require_once __DIR__.'/drivers.php';

/**
 * Runs one command, feeding output lines to $report about once a second.
 * $report returns true to stop the run. Returns [all lines, exit code, stopped].
 */
function execute(array $command, array $env, string $cwd, string $prompt, callable $report, int $timeout = 900): array
{
    // setsid: the CLI leads its own process group, so stopping it also stops its children.
    $process = proc_open(['setsid', ...$command], [['pipe', 'r'], ['pipe', 'w'], ['redirect', 1]], $pipes, $cwd, $env);
    if (! $process) {
        return [['could not start '.$command[0]], 127, false];
    }
    fwrite($pipes[0], $prompt);
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);

    $lines = $pending = [];
    $buffer = '';
    $stopped = false;
    $started = time();
    $reported = 0.0;
    do {
        $status = proc_get_status($process);
        $read = [$pipes[1]];
        $write = $except = null;
        if (stream_select($read, $write, $except, 0, 200000)) {
            $buffer .= (string) stream_get_contents($pipes[1]);
        }
        if (! $status['running']) {
            $buffer .= stream_get_contents($pipes[1])."\n";
        }
        $parts = explode("\n", $buffer);
        $buffer = array_pop($parts);
        foreach ($parts as $line) {
            if (trim($line) !== '') {
                $lines[] = $pending[] = $line;
            }
        }
        if (microtime(true) - $reported >= 1 || ! $status['running']) {
            $reported = microtime(true);
            $stop = $report(array_splice($pending, 0, 500)) || time() - $started > $timeout;
            if ($stop && $status['running'] && ! $stopped) {
                $stopped = true;
                posix_kill(-$status['pid'], 9);
            }
        }
    } while ($status['running']);
    proc_close($process);

    return [$lines, $status['exitcode'], $stopped];
}
