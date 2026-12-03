import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { RolesGuard, SessionGuard } from './admin.guard';
import { AdminService } from './admin.service';
import { ADMIN_DB, Db, openDatabase } from './db';

/**
 * Global so any module can protect a route with SessionGuard and RolesGuard
 * without repeating the import. The database provider is created once.
 */
@Global()
@Module({
  providers: [
    { provide: ADMIN_DB, useFactory: () => openDatabase() },
    AdminService,
    SessionGuard,
    RolesGuard,
  ],
  controllers: [AdminController],
  exports: [AdminService, SessionGuard, RolesGuard],
})
export class AdminModule implements OnModuleDestroy {
  constructor(@Inject(ADMIN_DB) private readonly db: Db) {}

  onModuleDestroy(): void {
    this.db.close();
  }
}
