<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('messages', function (Blueprint $t) {
            // Kept so that voice can be refused wherever an approval is needed.
            $t->string('source')->default('typed');
            $t->text('speech_text')->nullable();
        });
    }
};
