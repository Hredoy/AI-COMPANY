<?php

/** One way of asking a model. An API-key driver can be added next to these. */
interface ModelDriver
{
    /** @return list<string> the command; the prompt is written to its stdin */
    public function command(array $job, string $dir): array;

    public function env(string $profileDir): array;

    /** @param list<string> $lines @return array{ok: bool, output: ?string, error: ?string, tokens_in: ?int, tokens_out: ?int} */
    public function result(array $lines, string $dir, int $exit): array;
}

function events(array $lines): array
{
    return array_values(array_filter(array_map(fn ($line) => json_decode($line, true), $lines), 'is_array'));
}

final class CodexDriver implements ModelDriver
{
    public function command(array $job, string $dir): array
    {
        $command = ['codex', 'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
            // Nobody is there to approve anything, so never ask.
            '-c', 'approval_policy="never"',
            '--cd', $dir, '--output-last-message', "$dir/last.txt"];
        // The model only answers. With no shell it cannot read the sign-in files.
        foreach (['shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'browser_use', 'browser_use_external',
            'computer_use', 'in_app_browser', 'multi_agent'] as $feature) {
            array_push($command, '--disable', $feature);
        }
        if ($job['schema']) {
            file_put_contents("$dir/schema.json", json_encode($job['schema']));
            array_push($command, '--output-schema', "$dir/schema.json");
        }
        // The name comes from the app; anything unusual is ignored rather than passed on.
        if (preg_match('/^[a-z0-9.-]{1,40}$/', (string) ($job['model'] ?? ''))) {
            array_push($command, '-m', $job['model'], '-c', 'model_reasoning_effort="low"');
        }
        // The screenshot for a computer step. Before the other options: -i takes every word after it.
        if (! empty($job['image'])) {
            file_put_contents("$dir/screen.png", base64_decode($job['image']));
            array_splice($command, 2, 0, ['-i', "$dir/screen.png"]);
        }
        $command[] = '-';

        return $command;
    }

    public function env(string $profileDir): array
    {
        return ['CODEX_HOME' => $profileDir];
    }

    public function result(array $lines, string $dir, int $exit): array
    {
        $usage = [];
        $errors = [];
        foreach (events($lines) as $event) {
            $type = $event['type'] ?? '';
            $usage = $event['usage'] ?? $usage;
            if ($type === 'error' || $type === 'turn.failed') {
                $errors[] = $event['message'] ?? $event['error']['message'] ?? json_encode($event);
            }
        }
        $output = is_file("$dir/last.txt") ? file_get_contents("$dir/last.txt") : null;
        $ok = $exit === 0 && $output !== null && $output !== '';

        return [
            'ok' => $ok,
            'output' => $ok ? $output : null,
            'error' => $ok ? null : (implode("\n", array_unique($errors)) ?: implode("\n", array_slice($lines, -5)) ?: "exit code $exit"),
            'tokens_in' => $usage['input_tokens'] ?? null,
            'tokens_out' => $usage['output_tokens'] ?? null,
        ];
    }
}

final class ClaudeDriver implements ModelDriver
{
    public function command(array $job, string $dir): array
    {
        // --tools "" gives a text-only run.
        return ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config'];
    }

    public function env(string $profileDir): array
    {
        return ['CLAUDE_CONFIG_DIR' => $profileDir];
    }

    public function result(array $lines, string $dir, int $exit): array
    {
        $final = [];
        foreach (events($lines) as $event) {
            if (($event['type'] ?? '') === 'result') {
                $final = $event;
            }
        }
        $ok = $exit === 0 && $final && empty($final['is_error']);

        return [
            'ok' => $ok,
            'output' => $ok ? ($final['result'] ?? '') : null,
            'error' => $ok ? null : ($final['result'] ?? implode("\n", array_slice($lines, -5)) ?: "exit code $exit"),
            'tokens_in' => $final['usage']['input_tokens'] ?? null,
            'tokens_out' => $final['usage']['output_tokens'] ?? null,
        ];
    }
}
