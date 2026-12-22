<?php

// docker compose run --rm --no-deps runner php /runner/test.php
require __DIR__.'/lib.php';

function check(bool $ok, string $what): void
{
    echo ($ok ? 'ok   ' : 'FAIL ').$what."\n";
    $ok || exit(1);
}

$env = ['PATH' => getenv('PATH')];
$nothing = fn () => false;

[$lines, $exit] = execute(['sh', '-c', 'cat; echo; env'], $env, '/tmp', 'hello from stdin', $nothing);
check($exit === 0 && $lines[0] === 'hello from stdin', 'prompt goes in on stdin and output comes back');
check(! str_contains(implode("\n", $lines), 'RUNNER_TOKEN'), 'the child does not see the runner token');

$start = microtime(true);
[, , $stopped] = execute(['sh', '-c', 'sleep 30 & sleep 30'], $env, '/tmp', '', fn () => true);
check($stopped && microtime(true) - $start < 5, 'stop kills the whole process group');

$dir = '/tmp/t';
@mkdir($dir);
$fast = (new CodexDriver)->command(['schema' => null, 'model' => 'gpt-6-luna'], $dir);
check(in_array('gpt-6-luna', $fast) && end($fast) === '-', 'a chat model is passed on');
check(! in_array('-m', (new CodexDriver)->command(['schema' => null, 'model' => '-x; rm'], $dir)), 'a strange model name is ignored');
file_put_contents("$dir/last.txt", 'answer');
$codex = (new CodexDriver)->result(['{"type":"turn.completed","usage":{"input_tokens":3,"output_tokens":2}}'], $dir, 0);
check($codex['ok'] && $codex['output'] === 'answer' && $codex['tokens_in'] === 3, 'codex result and tokens are read');
unlink("$dir/last.txt");
$failed = (new CodexDriver)->result(['{"type":"turn.failed","error":{"message":"usage limit reached"}}'], $dir, 1);
check(! $failed['ok'] && $failed['error'] === 'usage limit reached', 'codex error is reported');

$claude = (new ClaudeDriver)->result(['{"type":"result","is_error":false,"result":"done","usage":{"input_tokens":1,"output_tokens":1}}'], $dir, 0);
check($claude['ok'] && $claude['output'] === 'done', 'claude result is read');
