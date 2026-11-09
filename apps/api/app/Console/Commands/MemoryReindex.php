<?php

namespace App\Console\Commands;

use App\Services\Memory\MemoryIndexer;
use Illuminate\Console\Command;
use Illuminate\Contracts\Cache\LockTimeoutException;

class MemoryReindex extends Command
{
    protected $signature = 'memory:reindex';

    protected $description = 'Re-index the markdown vault into the memory index';

    public function handle(MemoryIndexer $indexer): int
    {
        try {
            $result = MemoryIndexer::locked(fn () => $indexer->syncAll());
        } catch (LockTimeoutException) {
            $this->error('A vault sync is running; try again in a moment.');

            return self::FAILURE;
        }
        $this->line(json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }
}
