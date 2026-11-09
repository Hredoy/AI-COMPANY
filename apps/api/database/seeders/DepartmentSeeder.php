<?php

namespace Database\Seeders;

use App\Models\Department;
use Illuminate\Database\Seeder;

class DepartmentSeeder extends Seeder
{
    public const DEPARTMENTS = [
        'engineering' => 'Engineering',
        'design' => 'Design',
        'devops' => 'DevOps',
        'qa' => 'Quality Assurance',
    ];

    public function run(): void
    {
        foreach (self::DEPARTMENTS as $key => $name) {
            Department::firstOrCreate(['key' => $key], ['name' => $name, 'status' => 'active']);
        }
    }
}
