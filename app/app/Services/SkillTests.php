<?php

namespace App\Services;

use App\Models\Run;
use App\Models\RunProfile;
use App\Models\SkillVersion;
use App\Models\Task;

/** Old and new text answer the same requests; plain checks judge them. No model judges a model. */
class SkillTests
{
    public static function cases(string $skill): array
    {
        $path = config('app.evals_dir')."/skills/$skill.json";

        return is_file($path) ? json_decode(file_get_contents($path), true, flags: JSON_THROW_ON_ERROR) : [];
    }

    public static function start(SkillVersion $new): void
    {
        abort_unless($new->status === 'proposed', 409, 'Only a proposed version is tested.');
        abort_if($new->test_status === 'running', 409, 'This test is already running.');
        $cases = self::cases($new->skill);
        abort_if(! $cases, 422, 'This skill has no test cases.');

        $old = SkillVersion::where('skill', $new->skill)->where('status', 'active')->firstOrFail();
        $profile = RunProfile::where('is_default', true)->firstOrFail();
        $task = Task::create([
            'workspace_id' => $new->workspace_id, 'team' => 'growth',
            'title' => "Skill test: {$new->skill} v{$new->version}", 'request' => 'Skill test',
        ]);
        $new->update(['test_status' => 'running', 'test_report' => null]);

        foreach (['old' => $old, 'new' => $new] as $side => $version) {
            foreach ($cases as $i => $case) {
                RunQueue::add($task, $profile, 'eval', "Follow this skill.\n\n{$version->content}\n\nRequest: {$case['request']}",
                    ['version' => $new->id, 'against' => $old->id, 'side' => $side, 'case' => $i] + ($new->skill === 'replies' ? ['model' => 'chat'] : []));
            }
        }
    }

    public static function passes(array $case, string $answer): bool
    {
        return (! isset($case['max_chars']) || mb_strlen($answer) <= $case['max_chars'])
            && (! isset($case['must_match']) || preg_match('/'.$case['must_match'].'/u', $answer) === 1)
            && (! isset($case['must_not']) || mb_stripos($answer, $case['must_not']) === false);
    }

    /** Called for each finished test run; decides once all of them are in. */
    public static function record(Run $run, Task $task): void
    {
        $meta = json_decode((string) $run->meta, true);
        $new = SkillVersion::find($meta['version'] ?? 0);
        if (! $new || $new->test_status !== 'running') {
            return;
        }
        if ($run->status !== 'done') {
            Run::where('task_id', $task->id)->where('status', 'queued')->update(['status' => 'stopped', 'finished_at' => now()]);
            $new->update(['test_status' => 'failed', 'test_report' => json_encode(['error' => "A test run was {$run->status}."])]);
            $task->update(['status' => $run->status]);

            return;
        }
        $runs = Run::where('task_id', $task->id)->get();
        if ($runs->whereIn('status', ['queued', 'running'])->isNotEmpty()) {
            return;
        }

        $cases = self::cases($new->skill);
        $results = [];
        foreach ($runs as $r) {
            $m = json_decode((string) $r->meta, true);
            $answer = json_decode((string) $r->output, true)['answer'] ?? null;
            $results[$m['side']][$m['case']] = is_string($answer) && self::passes($cases[$m['case']] ?? [], $answer);
        }
        $rows = [];
        $fixed = $broke = 0;
        foreach ($cases as $i => $case) {
            $before = $results['old'][$i] ?? false;
            $after = $results['new'][$i] ?? false;
            $fixed += ! $before && $after;
            $broke += $before && ! $after;
            $rows[] = ['name' => $case['name'], 'old' => $before, 'new' => $after];
        }
        // Better means: fixes something and breaks nothing.
        $passed = $fixed > 0 && $broke === 0;
        $new->update(['test_status' => $passed ? 'passed' : 'failed', 'test_report' => json_encode(['against' => $meta['against'], 'cases' => $rows])]);
        $task->update(['status' => 'done', 'result' => $passed ? "Passed: fixes $fixed, breaks none." : "Failed: fixes $fixed, breaks $broke."]);
    }
}
