/** Keep exactly one session per Start/Resume attempt, and close it regardless
 * of commit, cancellation or failure. A fresh attempt creates a fresh worker. */
export async function withLargeSession<T extends {close():Promise<void>},R>(create:()=>T|null|Promise<T|null>,run:(session:T|null)=>Promise<R>,preflight?:(session:T|null)=>Promise<void>):Promise<R>{
 const session=await create();
 try{await preflight?.(session);return await run(session)}finally{await session?.close()}
}
