<?php

namespace App\Console\Commands;

use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use Illuminate\Console\Command;

/** Creates three isolated demo projects (keys DERP, DHRM, DMOB) so the Tasks tab and the office have something to show. */
class DemoSeed extends Command
{
    protected $signature = 'demo:seed {path : Folder holding the demo git checkouts (erp, hrm, mob)}';

    protected $description = 'Create demo projects with repositories and members (dev only; idempotent; touches nothing else)';

    /** key, name, folder, priority, members */
    private const DEMO = [
        ['DERP', 'Demo ERP', 'erp', 1, ['BE-001', 'QA-001']],
        ['DHRM', 'Demo HRM', 'hrm', 2, ['FE-001']],
        ['DMOB', 'Demo Mobile', 'mob', 3, ['APP-001']],
    ];

    public function handle(): int
    {
        if (app()->environment('production')) {
            $this->error('Refusing to create demo data in production.');

            return self::FAILURE;
        }
        $codes = collect(self::DEMO)->flatMap(fn ($d) => $d[4])->unique()->all();
        $found = Employee::whereIn('employee_id', $codes)->pluck('id', 'employee_id');
        $missing = array_diff($codes, $found->keys()->all());
        if ($missing) {
            $this->error('These employees do not exist yet (run the seeders first): '.implode(', ', $missing));

            return self::FAILURE;
        }
        $base = rtrim(str_replace('\\', '/', (string) $this->argument('path')), '/');
        foreach (self::DEMO as [$key, $name, $dir, $priority, $members]) {
            $project = Project::firstOrCreate(['key' => $key], ['name' => $name, 'priority' => $priority]);
            ProjectRepository::updateOrCreate(
                ['project_id' => $project->id, 'full_name' => "demo/$dir"],
                ['provider' => 'local', 'protected_branches' => ['main'], 'local_path' => "$base/$dir", 'default_branch' => 'main'],
            );
            foreach ($members as $code) {
                ProjectMember::firstOrCreate(['project_id' => $project->id, 'employee_id' => $found[$code]]);
            }
            $this->line("$key  $name  ->  $base/$dir  (".implode(', ', $members).')');
        }

        return self::SUCCESS;
    }
}
