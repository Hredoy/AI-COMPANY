<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $this->call(WorkforceSeeder::class);

        $email = env('CEO_EMAIL');
        $password = env('CEO_PASSWORD');
        if (! $email || ! $password) {
            $this->command?->warn('CEO_EMAIL / CEO_PASSWORD not set; no CEO user seeded.');
            return;
        }
        $user = User::firstOrNew(['email' => strtolower($email)]);
        $user->name = env('CEO_NAME', 'CEO');
        $user->password = $password;
        $user->forceFill(['role' => 'ceo'])->save();
    }
}
