<?php

namespace App\Services;

class Skills
{
    /** Given to every agent. The file is versioned in git and Emon owns it. */
    public static function core(): string
    {
        $path = config('app.skills_dir').'/core/fde/SKILL.md';

        return is_file($path) ? mb_substr(file_get_contents($path), 0, 6000) : '';
    }
}
