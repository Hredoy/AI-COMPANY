<?php

namespace App\Services;

use Illuminate\Support\Str;

/** Hands code to the sandbox container through a shared folder. The sandbox has no network. */
class Sandbox
{
    public const LANGUAGES = ['php', 'python', 'node'];

    private const WAIT_SECONDS = 30;

    /** @return array{0: bool, 1: string} */
    public function run(string $language, string $code): array
    {
        $dir = config('app.sandbox_dir');
        $id = (string) Str::uuid();
        // Written beside, then renamed, so the sandbox never reads half a file.
        file_put_contents("$dir/in/$id.tmp", json_encode(['language' => $language, 'code' => $code]));
        // The sandbox loop is not in our group. The folder itself keeps everyone else out.
        chmod("$dir/in/$id.tmp", 0644);
        rename("$dir/in/$id.tmp", "$dir/in/$id.json");

        $out = "$dir/out/$id.json";
        for ($i = 0; $i < self::WAIT_SECONDS * 5; $i++) {
            clearstatcache(true, $out);
            if (is_file($out)) {
                $result = json_decode((string) file_get_contents($out), true);
                unlink($out);

                return [(bool) ($result['ok'] ?? false), (string) ($result['output'] ?? '')];
            }
            usleep(200000);
        }
        @unlink("$dir/in/$id.json");

        return [false, 'The sandbox did not answer.'];
    }
}
