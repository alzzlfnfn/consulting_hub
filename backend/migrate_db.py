"""Copies every table from one database to another, for moving from the single-file database to PostgreSQL.

    python migrate_db.py sqlite:///./ax-local.db postgresql+psycopg://localhost/ax_hub

The target must be empty (pass --replace to clear it first). The source is only read.
Rows that point at something that no longer exists are left out and counted, because PostgreSQL refuses them.
"""
import argparse
import os
import sys

from sqlalchemy import create_engine, func, select


def reset_counters(target, tables):
    """After rows are copied with their numbers, PostgreSQL's counters still start at 1 and the next new row would collide.
    Each counter is moved past the highest number in its table."""
    if target.url.get_backend_name() != "postgresql":
        return
    from sqlalchemy import Integer, text
    with target.begin() as write:
        for table in tables:
            for column in table.primary_key.columns:
                if isinstance(column.type, Integer) and len(table.primary_key.columns) == 1:
                    counter = write.execute(text("select pg_get_serial_sequence(:t, :c)"), {"t": table.name, "c": column.name}).scalar()
                    if counter:
                        write.execute(text(f"select setval('{counter}', greatest((select coalesce(max({column.name}), 0) from {table.name}), 1))"))
                        print(f"counter of {table.name}.{column.name} reset")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("source")
    parser.add_argument("target")
    parser.add_argument("--replace", action="store_true", help="empty the target first")
    args = parser.parse_args()
    os.environ["DATABASE_URL"] = args.source
    import app  # the table definitions

    source, target = create_engine(args.source), create_engine(args.target)
    tables = app.Base.metadata.sorted_tables
    if args.replace:
        app.Base.metadata.drop_all(target)
    app.Base.metadata.create_all(target)
    with target.connect() as check:
        filled = [table.name for table in tables if check.execute(select(func.count()).select_from(table)).scalar()]
    if filled:
        sys.exit(f"The target already has data in: {', '.join(filled)}. Use --replace to clear it first.")
    keys, left_out = {}, {}
    # The columns other tables point at. Their values are remembered to check each link.
    referenced = {(key.column.table.name, key.column.name) for table in tables for column in table.columns for key in column.foreign_keys}
    with source.connect() as read, target.begin() as write:
        for table in tables:
            rows = [dict(row._mapping) for row in read.execute(select(table))]
            kept = []
            for row in rows:
                # A row whose parent is gone cannot be stored where links between tables are enforced.
                if all(row[column.name] is None or row[column.name] in keys.get((key.column.table.name, key.column.name), ())
                       for column in table.columns for key in column.foreign_keys):
                    kept.append(row)
            if len(kept) != len(rows):
                left_out[table.name] = len(rows) - len(kept)
            for column in table.columns:
                if (table.name, column.name) in referenced:
                    keys[(table.name, column.name)] = {row[column.name] for row in kept}
            for start in range(0, len(kept), 200):
                write.execute(table.insert(), kept[start:start + 200])
            print(f"{table.name}: {len(kept)}" + (f" (left out {len(rows) - len(kept)})" if len(kept) != len(rows) else ""))
    reset_counters(target, tables)
    if left_out:
        print("Left out rows without a parent:", left_out)
    print("Done.")


if __name__ == "__main__":
    main()
