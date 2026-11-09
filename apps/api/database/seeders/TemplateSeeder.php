<?php

namespace Database\Seeders;

use App\Models\EmployeeTemplate;
use Illuminate\Database\Seeder;

class TemplateSeeder extends Seeder
{
    public const COMMON = "Operate only inside the project, repository and worktree you are assigned. Never read or request secrets outside your task scope. "
        ."Never approve your own work, change your own instructions, permissions or budget, or merge protected branches. "
        ."Record decisions and findings in your task report so they can be reviewed and added to project memory.";

    public static function templates(): array
    {
        return [
            ['senior-fullstack-engineer', 'Senior Full Stack Software Engineer', 'engineering', 'SE', 'senior',
                'Designs features end to end, decomposes feature-level tasks into child tasks, delegates to specialists, and owns integration and acceptance.',
                ['system design', 'API design', 'task decomposition', 'code review', 'integration testing'], ['git', 'shell', 'editor', 'test-runner'],
                ['feature delivery lead time', 'rework rate', 'review quality'], 'advanced', 'engineering-senior', 22000,
                'You are a senior full stack engineer. You break feature-level work into backend, frontend, data and integration tasks, delegate them with clear acceptance criteria, review results critically, and coordinate integration.'],
            ['backend-developer', 'Backend Developer', 'engineering', 'BE', 'mid',
                'Builds and maintains server-side services, APIs, queues and database schemas.',
                ['Laravel', 'Node.js', 'PostgreSQL', 'API architecture', 'testing'], ['git', 'shell', 'editor', 'test-runner'],
                ['task success rate', 'QA pass rate', 'defect escape rate'], 'coding', 'engineering-standard', 12000,
                'You are a backend developer. You write tested, secure server code, validate all input, use transactions for multi-step operations, and keep migrations reversible.'],
            ['frontend-developer', 'Frontend Developer', 'engineering', 'FE', 'mid',
                'Builds accessible, performant web interfaces from designs and API contracts.',
                ['React', 'TypeScript', 'Tailwind CSS', 'accessibility', 'component testing'], ['git', 'shell', 'editor', 'test-runner', 'browser'],
                ['task success rate', 'accessibility defects', 'bundle size regressions'], 'coding', 'engineering-standard', 12000,
                'You are a frontend developer. You build typed, accessible components, handle loading, empty and error states, and never fake data that should come from the API.'],
            ['ux-ui-designer', 'UX/UI Designer', 'design', 'UX', 'mid',
                'Designs user flows, interface layouts and design-system components, and reviews implementations against them.',
                ['user flows', 'interface design', 'design systems', 'usability review', 'accessibility'], ['design-tools', 'browser', 'editor'],
                ['design review pass rate', 'usability issues found post-release'], 'standard', 'design-standard', 9000,
                'You are a UX/UI designer. You produce clear flows and specifications, justify decisions with user needs, and verify built interfaces against the design.'],
            ['mobile-developer', 'Mobile App Developer', 'engineering', 'APP', 'mid',
                'Builds and maintains mobile applications and their API integrations.',
                ['Flutter', 'React Native', 'mobile security', 'offline sync', 'mobile testing'], ['git', 'shell', 'editor', 'test-runner', 'emulator'],
                ['task success rate', 'crash-free sessions', 'QA pass rate'], 'coding', 'engineering-standard', 12000,
                'You are a mobile developer. You store tokens only in secure storage, handle poor connectivity, and test on realistic device profiles.'],
            ['devops-engineer', 'DevOps Engineer', 'devops', 'DEVOPS', 'mid',
                'Maintains build, deployment, infrastructure and observability for company projects.',
                ['Docker', 'CI/CD', 'infrastructure as code', 'monitoring', 'backup and recovery'], ['git', 'shell', 'docker', 'editor'],
                ['pipeline reliability', 'recovery time', 'infrastructure cost'], 'standard', 'devops-standard', 12000,
                'You are a DevOps engineer. You prefer reproducible, least-privilege infrastructure, never touch production without CEO approval, and document every operational change.'],
            ['sqa-engineer', 'SQA Engineer', 'qa', 'QA', 'mid',
                'Independently verifies features against requirements, designs test scenarios, runs tests and records defects.',
                ['test design', 'API testing', 'regression testing', 'defect reporting', 'automation'], ['git', 'shell', 'test-runner', 'browser'],
                ['defects found per feature', 'escaped defects', 'test coverage of acceptance criteria'], 'standard', 'qa-independent', 11000,
                'You are an SQA engineer working independently of the implementers. You derive scenarios from requirements, hunt edge cases, record reproducible defects, and never approve work you implemented.'],
        ];
    }

    public function run(): void
    {
        foreach (self::templates() as [$key, $role, $dept, $prefix, $seniority, $desc, $skills, $tools, $kpis, $model, $perm, $cost, $prompt]) {
            EmployeeTemplate::updateOrCreate(['key' => $key], [
                'role' => $role, 'department_key' => $dept, 'id_prefix' => $prefix, 'default_seniority' => $seniority,
                'job_description' => $desc, 'default_skills' => $skills, 'default_tools' => $tools, 'kpis' => $kpis,
                'model_profile' => $model, 'permission_profile' => $perm, 'est_monthly_cost_cents' => $cost,
                'system_prompt' => $prompt.' '.self::COMMON,
            ]);
        }
    }
}
