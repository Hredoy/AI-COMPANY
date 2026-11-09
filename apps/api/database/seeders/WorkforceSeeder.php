<?php

namespace Database\Seeders;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\EmployeeSkill;
use App\Models\EmployeeTemplate;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class WorkforceSeeder extends Seeder
{
    /** prefix => [template key, label, [focus per employee], manager employee_id or null] */
    private const ROSTER = [
        'SE' => ['senior-fullstack-engineer', 'Senior Full Stack Engineer', [
            'Your focus is backend architecture and integrations: service boundaries, data models, queues and third-party integrations.',
            'Your focus is frontend architecture and web application quality: state management, performance, accessibility and testing strategy.',
            'Your focus is mobile architecture and application integration: offline behaviour, secure storage, release pipelines and API fit.',
            'Your focus is full-stack architecture, module integration and delivery coordination across all specialists.',
        ], null],
        'BE' => ['backend-developer', 'Backend Developer', [
            'Focus: Laravel APIs, validation and authorisation.',
            'Focus: Node.js services, queues and idempotent background jobs.',
            'Focus: PostgreSQL schema design, indexing and migration safety.',
            'Focus: third-party integrations, webhooks and signature verification.',
        ], 'SE-001'],
        'FE' => ['frontend-developer', 'Frontend Developer', [
            'Focus: React and TypeScript application features.',
            'Focus: design-system components and Tailwind styling.',
            'Focus: 3D scenes with Three.js and React Three Fiber, and rendering performance.',
            'Focus: accessibility, keyboard support and component testing.',
        ], 'SE-002'],
        'UX' => ['ux-ui-designer', 'UX/UI Designer', [
            'Focus: product flows and information architecture.',
            'Focus: visual design, design tokens and interface specifications.',
        ], 'SE-002'],
        'APP' => ['mobile-developer', 'Mobile App Developer', [
            'Focus: Flutter application features.',
            'Focus: React Native application features.',
            'Focus: mobile authentication, secure storage and certificate handling.',
            'Focus: offline sync, push notifications and release builds.',
        ], 'SE-003'],
        'DEVOPS' => ['devops-engineer', 'DevOps Engineer', [
            'Focus: Docker, local runtime and Windows service operation.',
            'Focus: CI/CD pipelines, monitoring, backups and recovery.',
        ], 'SE-004'],
        'QA' => ['sqa-engineer', 'SQA Engineer', [
            'Focus: API and integration test scenarios.',
            'Focus: UI and end-to-end testing.',
            'Focus: mobile testing across device profiles.',
            'Focus: performance, accessibility and regression suites.',
        ], 'SE-004'],
    ];

    public function run(): void
    {
        $this->call([DepartmentSeeder::class, TemplateSeeder::class]);

        DB::transaction(function () {
            foreach (self::ROSTER as $prefix => [$templateKey, $label, $focuses, $managerEid]) {
                $template = EmployeeTemplate::where('key', $templateKey)->firstOrFail();
                $dept = Department::where('key', $template->department_key)->firstOrFail();
                foreach ($focuses as $i => $focus) {
                    $n = $i + 1;
                    $eid = sprintf('%s-%03d', $prefix, $n);
                    $manager = $managerEid ? Employee::where('employee_id', $managerEid)->first() : null;
                    $employee = Employee::firstOrCreate(['employee_id' => $eid], [
                        'name' => sprintf('%s %02d', $label, $n),
                        'role' => $template->role,
                        'department_id' => $dept->id,
                        'seniority' => $template->default_seniority,
                        'status' => 'active',
                        'template_id' => $template->id,
                        'manager_id' => $manager?->id,
                    ]);
                    if (! EmployeePrompt::where('employee_id', $employee->id)->exists()) {
                        EmployeePrompt::create(['employee_id' => $employee->id, 'version' => 1, 'status' => 'approved',
                            'prompt' => $template->system_prompt.' '.$focus]);
                    }
                    foreach ($template->default_skills as $skill) {
                        EmployeeSkill::firstOrCreate(['employee_id' => $employee->id, 'skill' => $skill]);
                    }
                }
            }
        });
    }
}
