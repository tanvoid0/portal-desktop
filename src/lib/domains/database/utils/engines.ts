/** What the sidebar and the Query tab call each database engine. */
export const ENGINES: Record<string, { label: string; devicon: string }> = {
  sqlite: { label: 'SQLite', devicon: 'devicon-sqlite-plain' },
  postgres: { label: 'Postgres', devicon: 'devicon-postgresql-plain' },
  mysql: { label: 'MySQL', devicon: 'devicon-mysql-original' },
  mongodb: { label: 'MongoDB', devicon: 'devicon-mongodb-plain' },
  redis: { label: 'Redis', devicon: 'devicon-redis-plain' },
};
