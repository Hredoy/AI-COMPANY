<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\Setup;
use Illuminate\Console\Command;

class CreateOwner extends Command
{
    protected $signature = 'company:owner';

    protected $description = 'Create your login, workspace, first agents and run profiles';

    public function handle(): int
    {
        if (User::exists()) {
            $this->error('An owner already exists.');

            return self::FAILURE;
        }
        $name = $this->ask('Your name');
        $email = $this->ask('Email');
        $password = (string) $this->secret('Password (at least 12 characters)');
        if (! $name || ! filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 12) {
            $this->error('Need a name, a valid email and a password of 12+ characters.');

            return self::FAILURE;
        }
        Setup::owner($name, $email, $password);
        $this->info('Created. Open http://127.0.0.1:18080 and log in.');

        return self::SUCCESS;
    }
}
