import { pool } from "../db";

// Whether one of the user's linked accounts owns this game.
export async function userOwnsGame(userId: string, gameId: string): Promise<boolean> {
    const owns = await pool.query(
        `select 1 from user_owned_games uog
         join user_platform_accounts upa on upa.id = uog.user_platform_account_id
         where upa.user_id = $1 and uog.game_id = $2
         limit 1`,
        [userId, gameId]
    );
    return owns.rows.length > 0;
}
