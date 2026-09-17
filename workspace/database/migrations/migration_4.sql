begin;

-- The owned integration surface is toolkit-relative camelCase. The original
-- Composio identifier remains in integration_tool_implementation.provider_tool_id.
do $$
begin
    if exists (
        with proposed as (
            select
                tool.id,
                tool.toolkit_id,
                case
                    when left(tool.slug, length(toolkit.slug) + 1) = upper(toolkit.slug) || '_'
                        then substr(tool.slug, length(toolkit.slug) + 2)
                    else tool.slug
                end as unprefixed_slug
            from integration_tool tool
            join integration_toolkit toolkit on toolkit.id = tool.toolkit_id
            where tool.slug ~ '^[A-Z0-9_]+$'
        ), normalized as (
            select
                id,
                toolkit_id,
                lower(left(replace(initcap(replace(lower(unprefixed_slug), '_', ' ')), ' ', ''), 1)) ||
                    substr(replace(initcap(replace(lower(unprefixed_slug), '_', ' ')), ' ', ''), 2) as slug
            from proposed
            union all
            select id, toolkit_id, slug
            from integration_tool
            where slug !~ '^[A-Z0-9_]+$'
        )
        select 1
        from normalized
        group by toolkit_id, slug
        having count(*) > 1
    ) then
        raise exception 'Cannot normalize integration_tool slugs: duplicate toolkit-relative camelCase slug';
    end if;

    update integration_tool tool
    set slug = lower(left(replace(initcap(replace(lower(case
            when left(tool.slug, length(toolkit.slug) + 1) = upper(toolkit.slug) || '_'
                then substr(tool.slug, length(toolkit.slug) + 2)
            else tool.slug
        end), '_', ' ')), ' ', ''), 1)) ||
        substr(replace(initcap(replace(lower(case
            when left(tool.slug, length(toolkit.slug) + 1) = upper(toolkit.slug) || '_'
                then substr(tool.slug, length(toolkit.slug) + 2)
            else tool.slug
        end), '_', ' ')), ' ', ''), 2)
    from integration_toolkit toolkit
    where toolkit.id = tool.toolkit_id
      and tool.slug ~ '^[A-Z0-9_]+$';
end $$;

commit;
