<?php

namespace App\Services;

use App\Models\SkillVersion;
use Illuminate\Support\Facades\DB;

/**
 * Skills are versioned. The file in git is version 1. Agents only ever get the active version, and a
 * new one becomes active only after its tests passed and Emon clicked on that exact text.
 */
class Skills
{
    public const KEYS = ['fde', 'replies'];

    public const MAX_CHARS = 4000;

    public static function file(string $key): string
    {
        $path = config('app.skills_dir')."/core/$key/SKILL.md";

        return is_file($path) ? mb_substr(file_get_contents($path), 0, self::MAX_CHARS) : '';
    }

    public static function active(string $key): string
    {
        return SkillVersion::where('skill', $key)->where('status', 'active')->value('content') ?? self::file($key);
    }

    /** Given to agents. */
    public static function prompt(): string
    {
        return implode("\n\n", array_map(fn (string $key) => self::active($key), self::KEYS));
    }

    public static function propose(string $key, string $content, ?string $reason = null): SkillVersion
    {
        abort_unless(in_array($key, self::KEYS, true), 404);
        $content = trim(Gateway::clean($content, self::MAX_CHARS));
        abort_if($content === '' || $content === trim(self::active($key)), 422, 'The new text is empty or the same as the active one.');

        return DB::transaction(function () use ($key, $content, $reason) {
            DB::select('select pg_advisory_xact_lock(2)');
            if (! SkillVersion::where('skill', $key)->exists()) {
                self::create($key, 1, self::file($key), 'The file in git.', 'active');
            }

            return self::create($key, SkillVersion::where('skill', $key)->max('version') + 1, $content, $reason, 'proposed');
        });
    }

    /** Emon's click. $hash is of the text that was on screen. */
    public static function approve(int $id, string $hash): void
    {
        DB::transaction(function () use ($id, $hash) {
            DB::select('select pg_advisory_xact_lock(2)');
            $new = SkillVersion::findOrFail($id);
            abort_unless($new->status === 'proposed', 409, 'This version is not waiting for approval.');
            abort_unless(hash_equals($new->hash, $hash) && hash_equals($new->hash, hash('sha256', $new->content)), 409, 'The text changed. Review it again.');
            abort_unless($new->test_status === 'passed', 409, 'It has not passed its tests.');
            $old = SkillVersion::where('skill', $new->skill)->where('status', 'active')->firstOrFail();
            // It was tested against a particular version; if that changed, test again.
            abort_unless((json_decode((string) $new->test_report, true)['against'] ?? null) === $old->id, 409, 'The active version changed since the test. Test again.');
            $old->update(['status' => 'retired']);
            $new->update(['status' => 'active', 'previous_id' => $old->id]);
            Audit::log('skill.activated', ['skill' => $new->skill, 'version' => $new->version]);
        });
    }

    public static function rollback(string $key): void
    {
        DB::transaction(function () use ($key) {
            DB::select('select pg_advisory_xact_lock(2)');
            $current = SkillVersion::where('skill', $key)->where('status', 'active')->first();
            abort_unless($current?->previous_id, 409, 'There is no earlier version to go back to.');
            $current->update(['status' => 'retired']);
            SkillVersion::findOrFail($current->previous_id)->update(['status' => 'active']);
            Audit::log('skill.rolled_back', ['skill' => $key, 'from' => $current->version]);
        });
    }

    private static function create(string $key, int $version, string $content, ?string $reason, string $status): SkillVersion
    {
        return SkillVersion::create([
            'workspace_id' => Tenant::id(), 'skill' => $key, 'version' => $version, 'content' => $content,
            'hash' => hash('sha256', $content), 'reason' => $reason, 'status' => $status,
        ]);
    }
}
