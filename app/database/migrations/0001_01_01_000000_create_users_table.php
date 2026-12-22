<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // The tenant registry and the login table are read before a workspace is known, so no RLS.
        Schema::create('workspaces', function (Blueprint $t) {
            $t->id();
            $t->string('name');
            $t->boolean('killed')->default(false);
            $t->string('paused_reason')->nullable();
            $t->timestamps();
        });

        Schema::create('users', function (Blueprint $t) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $t->string('name');
            $t->string('email')->unique();
            $t->string('password');
            $t->text('mfa_secret')->nullable();
            $t->boolean('mfa_enabled')->default(false);
            $t->unsignedBigInteger('mfa_last_step')->nullable();
            $t->rememberToken();
            $t->timestamps();
        });
    }
};
