//! Editable Canvas import and export for a subset of Mermaid flowcharts.
//!
//! The codec covers classic node delimiters, subgraphs and explicit connectors.
//! Import assigns fresh geometry because the flowchart format omits Canvas bounds.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write;

use super::canvas::{Canvas, CanvasEdge, CanvasNode, CanvasNodeKind};
use super::error::{CoreError, CoreResult};

const MAX_SOURCE: usize = 1024 * 1024;
const MAX_NODES: usize = 4_000;
const MAX_EDGES: usize = 12_000;
const MAX_DEPTH: usize = 32;
const GAP: f64 = 72.0;
const FRAME_PAD: f64 = 36.0;
const FRAME_TOP: f64 = 56.0;

#[derive(Clone, Copy, Default)]
enum Direction {
    Right,
    Left,
    #[default]
    Down,
    Up,
}

impl Direction {
    fn read(input: &mut Input<'_>) -> CoreResult<Self> {
        match input.id()? {
            "LR" => Ok(Self::Right),
            "RL" => Ok(Self::Left),
            "TD" | "TB" => Ok(Self::Down),
            "BT" => Ok(Self::Up),
            _ => Err(input.error("expected direction LR, RL, TD, TB, or BT")),
        }
    }

    fn horizontal(self) -> bool {
        matches!(self, Self::Right | Self::Left)
    }
}

#[derive(Clone, Copy)]
struct Shape {
    name: &'static str,
    open: &'static str,
    close: &'static str,
    size: (f64, f64),
}

const SHAPES: &[Shape] = &[
    Shape {
        name: "database",
        open: "[(",
        close: ")]",
        size: (144., 120.),
    },
    Shape {
        name: "terminator",
        open: "([",
        close: "])",
        size: (208., 72.),
    },
    Shape {
        name: "circle",
        open: "((",
        close: "))",
        size: (120., 120.),
    },
    Shape {
        name: "decision",
        open: "{",
        close: "}",
        size: (176., 112.),
    },
    Shape {
        name: "rounded",
        open: "(",
        close: ")",
        size: (208., 96.),
    },
    Shape {
        name: "rect",
        open: "[",
        close: "]",
        size: (208., 96.),
    },
];

#[derive(Clone, Copy)]
enum Stroke {
    Solid,
    Dashed,
    Thick,
}

struct Link {
    stroke: Stroke,
    from_arrow: bool,
    to_arrow: bool,
    label: Option<String>,
}

struct Item {
    node: CanvasNode,
    parent: Option<usize>,
    direction: Option<Direction>,
    declared: bool,
}

#[derive(Default)]
struct Diagram {
    items: Vec<Item>,
    ids: HashMap<String, usize>,
    links: Vec<(usize, usize, Link)>,
    scope: Vec<(usize, usize)>,
    direction: Direction,
}

struct Input<'a> {
    rest: &'a str,
    line: usize,
}

fn invalid(line: usize, message: &str) -> CoreError {
    CoreError::Invalid(format!("Mermaid line {line}: {message}"))
}

fn id_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn reserved_id(id: &str) -> bool {
    matches!(
        id,
        "end"
            | "graph"
            | "flowchart"
            | "subgraph"
            | "direction"
            | "LR"
            | "RL"
            | "TD"
            | "TB"
            | "BT"
            | "style"
            | "class"
            | "classDef"
            | "linkStyle"
            | "click"
            | "default"
            | "call"
            | "href"
            | "interpolate"
            | "_blank"
            | "_self"
            | "_parent"
            | "_top"
    )
}

impl<'a> Input<'a> {
    fn error(&self, message: &str) -> CoreError {
        invalid(self.line, message)
    }

    fn take(&mut self, prefix: &str) -> bool {
        if let Some(rest) = self.rest.strip_prefix(prefix) {
            self.rest = rest;
            true
        } else {
            false
        }
    }

    fn spaces(&mut self) {
        self.rest = self.rest.trim_start();
    }

    fn id(&mut self) -> CoreResult<&'a str> {
        let mut end = 0;
        let mut chars = self.rest.char_indices().peekable();
        while let Some((offset, c)) = chars.next() {
            if id_char(c)
                || (offset > 0 && c == '-' && chars.peek().is_some_and(|&(_, next)| id_char(next)))
            {
                end = offset + c.len_utf8();
            } else {
                break;
            }
        }
        if end == 0 {
            return Err(self.error("expected a node ID"));
        }
        let (id, rest) = self.rest.split_at(end);
        self.rest = rest;
        Ok(id)
    }

    fn node_id(&mut self) -> CoreResult<&'a str> {
        let id = self.id()?;
        if reserved_id(id) {
            return Err(self.error(&format!("unsupported statement or reserved ID `{id}`")));
        }
        Ok(id)
    }

    fn at_end(&self) -> bool {
        self.rest.is_empty() || self.rest.starts_with(';') || self.rest.starts_with("%%")
    }

    fn quoted(&mut self) -> CoreResult<&'a str> {
        let (label, rest) = self
            .rest
            .split_once('"')
            .ok_or_else(|| self.error("unterminated quoted label"))?;
        self.rest = rest;
        Ok(label)
    }

    fn label(&mut self, close: &str) -> CoreResult<String> {
        self.spaces();
        let label = if self.take("\"") {
            let label = self.quoted()?;
            self.spaces();
            label
        } else {
            let end = self
                .rest
                .find(close)
                .ok_or_else(|| self.error("unterminated label"))?;
            let (label, rest) = self.rest.split_at(end);
            // Quoting distinguishes a literal delimiter from an unsupported shape.
            if label.contains(['[', ']', '{', '}', '(', ')', '"', '`']) {
                return Err(self.error("unsupported shape or unquoted label delimiter"));
            }
            self.rest = rest;
            label.trim()
        };
        if !self.take(close) {
            return Err(self.error(&format!("expected `{close}` after label")));
        }
        Ok(decode_label(label))
    }

    fn group_title(&mut self) -> CoreResult<(Option<&'a str>, String)> {
        self.spaces();
        if self.take("\"") {
            return Ok((None, decode_label(self.quoted()?)));
        }
        let start = self.rest;
        if let Ok(id) = self.id() {
            self.spaces();
            if self.take("[") {
                if reserved_id(id) {
                    return Err(self.error("reserved subgraph ID"));
                }
                return Ok((Some(id), self.label("]")?));
            }
            if self.at_end() && !reserved_id(id) {
                return Ok((Some(id), id.to_owned()));
            }
        }
        let end = statement_end(start);
        let (title, rest) = start.split_at(end);
        let title = title.trim_end();
        if title.is_empty() || title.contains(['[', ']', '"', '`', '{', '}']) {
            return Err(self.error("expected a subgraph title or `id[title]`"));
        }
        self.rest = rest;
        Ok((None, decode_label(title)))
    }

    fn link(&mut self) -> CoreResult<Link> {
        let from_arrow = self.take("<");
        let start = self.rest;
        let (stroke, glyph, min_len, text_start, text_end) = if self.take("-.") {
            self.rest = self.rest.trim_start_matches('.');
            let before = self.rest.len();
            self.rest = self.rest.trim_start_matches('-');
            (Stroke::Dashed, "-", before - self.rest.len(), "-.", ".-")
        } else if self.rest.starts_with('=') {
            self.rest = self.rest.trim_start_matches('=');
            (
                Stroke::Thick,
                "=",
                start.len() - self.rest.len(),
                "==",
                "==",
            )
        } else {
            self.rest = self.rest.trim_start_matches('-');
            (
                Stroke::Solid,
                "-",
                start.len() - self.rest.len(),
                "--",
                "--",
            )
        };
        let dashed = matches!(stroke, Stroke::Dashed);
        let expected = if dashed { 1 } else { 2 };
        let to_arrow = min_len >= expected && self.take(">");
        if to_arrow || min_len >= if dashed { 1 } else { 3 } {
            if !to_arrow && self.rest.starts_with(['o', 'x']) {
                return Err(self.error("circle and cross connector ends are unsupported"));
            }
            self.spaces();
            let label = self.take("|").then(|| self.label("|")).transpose()?;
            return Ok(Link {
                stroke,
                from_arrow,
                to_arrow,
                label,
            });
        }

        self.rest = start;
        if !self.take(text_start)
            || !self
                .rest
                .starts_with(|c: char| c.is_whitespace() || c == '"')
        {
            return Err(self.error("expected a supported connector or end of statement"));
        }
        self.spaces();
        let label = if self.take("\"") {
            let label = self.quoted()?;
            self.spaces();
            label
        } else {
            let end = self
                .rest
                .find(text_end)
                .filter(|&end| end == statement_end(&self.rest[..end]))
                .ok_or_else(|| self.error("unterminated connector label"))?;
            let (label, rest) = self.rest.split_at(end);
            self.rest = rest;
            label.trim_end()
        };
        if !self.take(text_end) || label.is_empty() {
            return Err(self.error("expected text and a closing connector after the label"));
        }
        let extra = self.take(glyph);
        while self.take(glyph) {}
        let to_arrow = self.take(">");
        if !dashed && !extra && !to_arrow {
            return Err(self.error("expected a closing connector after the label"));
        }
        Ok(Link {
            stroke,
            from_arrow,
            to_arrow,
            label: Some(decode_label(label)),
        })
    }
}

fn entity_at(text: &str) -> Option<(&str, usize)> {
    let text = text.strip_prefix('#')?;
    let len = text
        .bytes()
        .take(16)
        .take_while(u8::is_ascii_alphanumeric)
        .count();
    (len > 0 && text.as_bytes().get(len) == Some(&b';')).then(|| (&text[..len], len + 2))
}

fn statement_end(text: &str) -> usize {
    let mut offset = 0;
    while let Some(i) = text[offset..].find([';', '%', '#']) {
        offset += i;
        let rest = &text[offset..];
        if rest.starts_with(';') || rest.starts_with("%%") {
            return offset;
        }
        offset += entity_at(rest).map_or(1, |(_, len)| len);
    }
    text.len()
}

fn decode_label(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut tail = text;
    while let Some(offset) = tail.find('#') {
        out.push_str(&tail[..offset]);
        tail = &tail[offset..];
        if let Some((entity, len)) = entity_at(tail) {
            let decoded = match entity {
                "quot" => Some('"'),
                "apos" => Some('\''),
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "nbsp" => Some('\u{a0}'),
                "num" => Some('#'),
                _ => entity.parse::<u32>().ok().and_then(char::from_u32),
            };
            if let Some(c) = decoded {
                out.push(c);
                tail = &tail[len..];
                continue;
            }
        }
        out.push('#');
        tail = &tail[1..];
    }
    out.push_str(tail);
    out
}

fn escape_label(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_control()
            || matches!(
                c,
                '#' | '"'
                    | '|'
                    | ';'
                    | '<'
                    | '>'
                    | '&'
                    | '`'
                    | '\\'
                    | '%'
                    | '['
                    | ']'
                    | '('
                    | ')'
                    | '{'
                    | '}'
            )
        {
            let _ = write!(out, "#{};", u32::from(c));
        } else {
            out.push(c);
        }
    }
    out
}

fn new_node(id: String, kind: CanvasNodeKind) -> CanvasNode {
    CanvasNode {
        id,
        kind,
        x: 0.,
        y: 0.,
        width: 0.,
        height: 0.,
        text: None,
        file: None,
        subpath: None,
        url: None,
        label: None,
        color: None,
        shape: None,
        node_ref: None,
        author: None,
        votes: None,
        tags: Vec::new(),
        cells: Vec::new(),
        icon: None,
        extra: Default::default(),
    }
}

impl Item {
    fn set_shape(&mut self, shape: Shape, text: String) {
        self.node.shape = Some(shape.name.into());
        self.node.text = Some(text);
        (self.node.width, self.node.height) = shape.size;
    }
}

impl Diagram {
    fn add(
        &mut self,
        id: Option<&str>,
        kind: CanvasNodeKind,
        input: &Input<'_>,
    ) -> CoreResult<usize> {
        if self.items.len() == MAX_NODES {
            return Err(input.error("too many nodes and subgraphs"));
        }
        let index = self.items.len();
        if let Some(id) = id {
            self.ids.insert(id.into(), index);
        }
        self.items.push(Item {
            node: new_node(id.unwrap_or_default().into(), kind),
            parent: self.scope.last().map(|&(parent, _)| parent),
            direction: None,
            declared: false,
        });
        Ok(index)
    }

    fn node(&mut self, id: &str, input: &mut Input<'_>) -> CoreResult<usize> {
        input.spaces();
        if input.rest.starts_with("[/") || input.rest.starts_with("[\\") {
            return Err(input.error("unsupported node shape"));
        }
        let shape = SHAPES.iter().find(|shape| input.take(shape.open));
        let index = match self.ids.get(id) {
            Some(&index) => index,
            None => {
                let index = self.add(Some(id), CanvasNodeKind::Shape, input)?;
                self.items[index].set_shape(SHAPES[SHAPES.len() - 1], id.into());
                index
            }
        };
        if let Some(&shape) = shape {
            let item = &mut self.items[index];
            if item.node.kind == CanvasNodeKind::Group {
                return Err(input.error("a subgraph ID cannot also define a node"));
            }
            item.set_shape(shape, input.label(shape.close)?);
            self.declare(index);
        }
        Ok(index)
    }

    fn declare(&mut self, index: usize) {
        let item = &mut self.items[index];
        if !item.declared {
            item.parent = self.scope.last().map(|&(parent, _)| parent);
            item.declared = true;
        }
    }

    fn subgraph(&mut self, input: &mut Input<'_>) -> CoreResult<()> {
        if self.scope.len() == MAX_DEPTH {
            return Err(input.error("subgraphs nested too deeply"));
        }
        let (id, title) = input.group_title()?;
        let index = match id.and_then(|id| self.ids.get(id).copied()) {
            Some(index) if !self.items[index].declared => index,
            Some(_) => return Err(input.error("duplicate subgraph or node ID")),
            None => self.add(id, CanvasNodeKind::Group, input)?,
        };
        let item = &mut self.items[index];
        item.node = new_node(std::mem::take(&mut item.node.id), CanvasNodeKind::Group);
        item.node.label = Some(title);
        self.declare(index);
        self.scope.push((index, input.line));
        Ok(())
    }

    fn statement(&mut self, input: &mut Input<'_>) -> CoreResult<()> {
        let start = input.rest;
        match input.id()? {
            "subgraph" => return self.subgraph(input),
            "end" => {
                return self
                    .scope
                    .pop()
                    .map(|_| ())
                    .ok_or_else(|| input.error("unexpected subgraph end"));
            }
            "direction" => {
                let &(index, _) = self
                    .scope
                    .last()
                    .ok_or_else(|| input.error("direction statements belong inside subgraphs"))?;
                input.spaces();
                self.items[index].direction = Some(Direction::read(input)?);
                return Ok(());
            }
            _ => input.rest = start,
        }

        let id = input.node_id()?;
        let mut from = self.node(id, input)?;
        input.spaces();
        if input.at_end() {
            self.declare(from);
        }
        while !input.at_end() {
            if self.links.len() == MAX_EDGES {
                return Err(input.error("too many connectors"));
            }
            let link = input.link()?;
            input.spaces();
            let id = input.node_id()?;
            let to = self.node(id, input)?;
            self.links.push((from, to, link));
            from = to;
            input.spaces();
        }
        Ok(())
    }

    fn finish(mut self) -> Canvas {
        let mut used: HashSet<String> = self.ids.into_keys().collect();
        let mut next = 1;
        for item in &mut self.items {
            if item.node.id.is_empty() {
                item.node.id = unique_id(&mut used, "group", &mut next);
            }
        }
        layout(&mut self.items, &self.links, self.direction);

        let mut next = 1;
        let edges = self
            .links
            .into_iter()
            .map(|(from, to, link)| {
                let mut extra = std::collections::BTreeMap::new();
                let style = match link.stroke {
                    Stroke::Solid => None,
                    Stroke::Dashed => Some(serde_json::json!({ "dash": "dashed" })),
                    Stroke::Thick => Some(serde_json::json!({ "width": 4 })),
                };
                if let Some(style) = style {
                    extra.insert("style".into(), style);
                }
                CanvasEdge {
                    id: unique_id(&mut used, "edge", &mut next),
                    from_node: self.items[from].node.id.clone(),
                    from_side: (from == to).then(|| "right".into()),
                    to_node: self.items[to].node.id.clone(),
                    to_side: (from == to).then(|| "top".into()),
                    from_end: link.from_arrow.then(|| "arrow".into()),
                    to_end: Some(if link.to_arrow { "arrow" } else { "none" }.into()),
                    label: link.label,
                    color: None,
                    extra,
                }
            })
            .collect();
        Canvas {
            version: "1.0".into(),
            nodes: self.items.into_iter().map(|item| item.node).collect(),
            edges,
            ..Canvas::default()
        }
    }
}

fn unique_id(used: &mut HashSet<String>, prefix: &str, next: &mut usize) -> String {
    loop {
        let id = format!("{prefix}_{next}");
        *next += 1;
        if used.insert(id.clone()) {
            return id;
        }
    }
}

fn scoped_ranks(items: &[Item], links: &[(usize, usize, Link)]) -> Vec<usize> {
    let paths: Vec<_> = (0..items.len())
        .map(|index| {
            let mut path = vec![index];
            let mut parent = items[index].parent;
            while let Some(i) = parent {
                path.push(i);
                parent = items[i].parent;
            }
            path.reverse();
            path
        })
        .collect();
    let mut incoming = vec![0; items.len()];
    let mut outgoing = vec![Vec::new(); items.len()];
    for &(mut from, mut to, ref link) in links {
        if link.from_arrow && !link.to_arrow {
            std::mem::swap(&mut from, &mut to);
        }
        // A link crossing a frame boundary orders the first different siblings.
        if let Some((&a, &b)) = paths[from].iter().zip(&paths[to]).find(|(a, b)| a != b) {
            incoming[b] += 1;
            outgoing[a].push(b);
        }
    }

    let mut remaining: BTreeSet<_> = (0..items.len()).collect();
    let mut ready: BTreeSet<_> = remaining
        .iter()
        .copied()
        .filter(|&i| incoming[i] == 0)
        .collect();
    let mut ranks = vec![0; items.len()];
    while let Some(index) = ready.pop_first().or_else(|| remaining.first().copied()) {
        // If only a cycle remains, select its first item in source order.
        remaining.remove(&index);
        for &target in &outgoing[index] {
            if remaining.contains(&target) {
                ranks[target] = ranks[target].max(ranks[index] + 1);
                incoming[target] -= 1;
                if incoming[target] == 0 {
                    ready.insert(target);
                }
            }
        }
    }
    ranks
}

fn layout_scope(
    items: &mut [Item],
    children: &[Vec<usize>],
    ranks: &[usize],
    scope: usize,
    direction: Direction,
) -> (f64, f64) {
    let members = &children[scope];
    for &index in members {
        if items[index].node.kind == CanvasNodeKind::Group {
            let inner_direction = items[index].direction.unwrap_or(direction);
            let (width, height) = layout_scope(items, children, ranks, index, inner_direction);
            items[index].node.width = (width + FRAME_PAD * 2.).max(180.);
            items[index].node.height = (height + FRAME_TOP + FRAME_PAD).max(104.);
        }
    }

    let mut major: f64 = 0.;
    let mut total_minor: f64 = 0.;
    for row in members.chunk_by(|&a, &b| ranks[a] == ranks[b]) {
        let mut row_major: f64 = 0.;
        let mut minor: f64 = 0.;
        for &index in row {
            let node = &mut items[index].node;
            let (length, breadth) = if direction.horizontal() {
                (node.x, node.y) = (major, minor);
                (node.width, node.height)
            } else {
                (node.x, node.y) = (minor, major);
                (node.height, node.width)
            };
            row_major = row_major.max(length);
            minor += breadth + GAP;
        }
        total_minor = total_minor.max(minor - GAP);
        major += row_major + GAP;
    }
    let total_major = (major - GAP).max(0.);
    for &index in members {
        let node = &mut items[index].node;
        match direction {
            Direction::Left => node.x = total_major - node.x - node.width,
            Direction::Up => node.y = total_major - node.y - node.height,
            _ => {}
        }
    }
    if direction.horizontal() {
        (total_major, total_minor)
    } else {
        (total_minor, total_major)
    }
}

fn apply_offsets(items: &mut [Item], children: &[Vec<usize>], scope: usize, x: f64, y: f64) {
    for &index in &children[scope] {
        let node = &mut items[index].node;
        node.x += x;
        node.y += y;
        let (child_x, child_y) = (node.x + FRAME_PAD, node.y + FRAME_TOP);
        apply_offsets(items, children, index, child_x, child_y);
    }
}

fn layout(items: &mut [Item], links: &[(usize, usize, Link)], direction: Direction) {
    let root = items.len();
    let ranks = scoped_ranks(items, links);
    let mut children = vec![Vec::new(); root + 1];
    for (index, item) in items.iter().enumerate() {
        children[item.parent.unwrap_or(root)].push(index);
    }
    for members in &mut children {
        members.sort_by_key(|&index| ranks[index]);
    }
    layout_scope(items, &children, &ranks, root, direction);
    apply_offsets(items, &children, root, 0., 0.);
}

/// Read a raw Mermaid flowchart or one fenced `mermaid` block into an editable Canvas.
pub fn parse_mermaid(source: &str) -> CoreResult<Canvas> {
    if source.len() > MAX_SOURCE {
        return Err(invalid(1, "flowchart exceeds 1 MiB"));
    }
    let mut diagram = Diagram::default();
    let mut lines = source
        .strip_prefix('\u{feff}')
        .unwrap_or(source)
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim_matches([' ', '\t']).is_empty())
        .peekable();
    let fence = lines
        .next_if(|&(_, line)| line.trim() == "```mermaid")
        .map(|(i, _)| i + 1);
    let mut closed = false;
    let mut header = false;
    for (i, line) in lines {
        let line_num = i + 1;
        if line.chars().any(|c| c.is_control() && c != '\t') {
            return Err(invalid(line_num, "raw control character in flowchart"));
        }
        let mut input = Input {
            rest: line.trim(),
            line: line_num,
        };
        if closed {
            return Err(input.error("unexpected text after the Mermaid fence"));
        }
        if fence.is_some() && input.rest == "```" {
            closed = true;
            continue;
        }
        loop {
            input.spaces();
            if input.rest.is_empty() {
                break;
            }
            if input.rest.starts_with("%%{") {
                return Err(input.error("Mermaid directives are unsupported"));
            }
            if input.rest.starts_with("%%") {
                break;
            }
            if !header {
                if !matches!(input.id(), Ok("flowchart" | "graph")) {
                    return Err(input.error("expected a flowchart or graph header"));
                }
                input.spaces();
                if !input.at_end() {
                    diagram.direction = Direction::read(&mut input)?;
                }
                header = true;
            } else if !input.rest.starts_with(';') {
                diagram.statement(&mut input)?;
            }
            input.spaces();
            if input.take(";") {
                continue;
            }
            if !input.at_end() {
                return Err(input.error("unexpected text after statement"));
            }
        }
    }
    if let Some(line) = fence.filter(|_| !closed) {
        return Err(invalid(line, "unclosed Mermaid fence"));
    }
    if !header {
        return Err(invalid(
            fence.map_or(1, |line| line + 1),
            "missing flowchart header",
        ));
    }
    if let Some((_, line)) = diagram.scope.last() {
        return Err(invalid(*line, "unclosed subgraph"));
    }
    Ok(diagram.finish())
}

fn canvas_shape(node: &CanvasNode) -> Option<&'static Shape> {
    let name = match node.kind {
        CanvasNodeKind::Text | CanvasNodeKind::Sticky => "rect",
        CanvasNodeKind::Shape => match node.shape.as_deref() {
            None => "rect",
            Some("cylinder") => "database",
            Some("diamond") => "decision",
            Some("pill") => "terminator",
            Some(name) => name,
        },
        _ => return None,
    };
    SHAPES.iter().find(|shape| shape.name == name).or_else(|| SHAPES.last())
}

fn portable_id(id: &str) -> bool {
    id.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        && !reserved_id(id)
}

fn center(node: &CanvasNode) -> (f64, f64) {
    (node.x + node.width / 2., node.y + node.height / 2.)
}

fn export_children(nodes: &[&CanvasNode]) -> Vec<Vec<usize>> {
    let root = nodes.len();
    let mut children = vec![Vec::new(); root + 1];
    let groups: Vec<_> = nodes
        .iter()
        .enumerate()
        .filter_map(|(index, node)| {
            let area = node.width * node.height;
            (node.kind == CanvasNodeKind::Group
                && area.is_finite()
                && node.width > 0.
                && node.height > 0.)
                .then_some((index, area))
        })
        .collect();

    for (index, node) in nodes.iter().enumerate() {
        let (x, y) = center(node);
        // Board frames own items by centre; choose the smallest enclosing frame.
        // A strictly larger parent also keeps overlapping frames acyclic.
        let parent = groups
            .iter()
            .filter(|&&(group, area)| {
                let frame = nodes[group];
                (node.kind != CanvasNodeKind::Group || area > node.width * node.height)
                    && frame.x <= x
                    && x <= frame.x + frame.width
                    && frame.y <= y
                    && y <= frame.y + frame.height
            })
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map_or(root, |&(group, _)| group);
        children[parent].push(index);
    }
    children
}

fn export_direction(nodes: &[&CanvasNode], links: &[(usize, usize, &CanvasEdge)]) -> &'static str {
    let mut votes = [0; 4];
    for &(from, to, edge) in links {
        let (ax, ay) = center(nodes[from]);
        let (bx, by) = center(nodes[to]);
        let (mut dx, mut dy) = (bx - ax, by - ay);
        if edge.from_end.as_deref() == Some("arrow") && edge.to_end.as_deref() == Some("none") {
            (dx, dy) = (-dx, -dy);
        }
        if dx.is_finite() && dy.is_finite() && (dx != 0. || dy != 0.) {
            let direction = if dx.abs() >= dy.abs() {
                usize::from(dx < 0.)
            } else {
                2 + usize::from(dy < 0.)
            };
            votes[direction] += 1;
        }
    }
    let mut best = 0;
    for (index, &count) in votes.iter().enumerate() {
        if count > votes[best] {
            best = index;
        }
    }
    ["LR", "RL", "TD", "BT"][best]
}

fn export_edge(out: &mut String, edge: &CanvasEdge, from: &str, to: &str) {
    let style = edge.extra.get("style");
    let dash = style
        .and_then(|style| style.get("dash"))
        .and_then(serde_json::Value::as_str);
    let width = style
        .and_then(|style| style.get("width"))
        .and_then(serde_json::Value::as_f64);
    let left = edge.from_end.as_deref() == Some("arrow");
    let right = edge.to_end.as_deref().unwrap_or("arrow") == "arrow";
    // A single arrow at the start uses the portable forward arrow from the other node.
    let (from, to) = if left && !right {
        (to, from)
    } else {
        (from, to)
    };
    let double = left && right;
    let pointed = left || right;
    let middle = if matches!(dash, Some("dashed" | "dotted")) {
        "-.-"
    } else if width.is_some_and(|width| width >= 2.5) {
        if pointed {
            "=="
        } else {
            "==="
        }
    } else if pointed {
        "--"
    } else {
        "---"
    };
    let _ = write!(
        out,
        "    {from} {}{middle}{}",
        if double { "<" } else { "" },
        if pointed { ">" } else { "" }
    );
    if let Some(label) = &edge.label {
        let _ = write!(out, "|\"{}\"|", escape_label(label));
    }
    let _ = writeln!(out, " {to}");
}

/// Export live chart shapes, frames and explicit connections as a Mermaid flowchart.
pub fn export_mermaid(canvas: &Canvas) -> String {
    let mut ids = HashMap::new();
    let mut nodes = Vec::new();
    for node in &canvas.nodes {
        if node.kind == CanvasNodeKind::Group || canvas_shape(node).is_some() {
            ids.entry(node.id.as_str()).or_insert_with(|| {
                let index = nodes.len();
                nodes.push(node);
                index
            });
        }
    }
    let mut used: HashSet<String> = ids
        .keys()
        .filter(|id| portable_id(id))
        .map(|id| (*id).to_owned())
        .collect();
    let mut next = 1;
    let aliases: Vec<_> = nodes
        .iter()
        .map(|node| {
            if portable_id(&node.id) {
                node.id.clone()
            } else {
                unique_id(&mut used, "node", &mut next)
            }
        })
        .collect();
    let links: Vec<_> = canvas
        .edges
        .iter()
        .filter_map(|edge| {
            Some((
                *ids.get(edge.from_node.as_str())?,
                *ids.get(edge.to_node.as_str())?,
                edge,
            ))
        })
        .collect();

    let children = export_children(&nodes);
    let mut out = format!("flowchart {}\n", export_direction(&nodes, &links));
    let mut pending: Vec<_> = children[nodes.len()]
        .iter()
        .rev()
        .map(|&index| (Some(index), 1))
        .collect();
    while let Some((index, depth)) = pending.pop() {
        let pad = "    ".repeat(depth.min(MAX_DEPTH + 1));
        let Some(index) = index else {
            let _ = writeln!(out, "{pad}end");
            continue;
        };
        let node = nodes[index];
        let alias = &aliases[index];
        if node.kind == CanvasNodeKind::Group {
            let title = node
                .label
                .as_deref()
                .or(node.text.as_deref())
                .unwrap_or(&node.id);
            let _ = writeln!(out, "{pad}subgraph {alias} [\"{}\"]", escape_label(title));
            pending.push((None, depth));
            pending.extend(
                children[index]
                    .iter()
                    .rev()
                    .map(|&child| (Some(child), depth + 1)),
            );
        } else if let Some(shape) = canvas_shape(node) {
            let label = node
                .text
                .as_deref()
                .or(node.label.as_deref())
                .unwrap_or(&node.id);
            let _ = writeln!(
                out,
                "{pad}{alias}{}\"{}\"{}",
                shape.open,
                escape_label(label),
                shape.close
            );
        }
    }
    for (from, to, edge) in links {
        export_edge(&mut out, edge, &aliases[from], &aliases[to]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node<'a>(canvas: &'a Canvas, id: &str) -> &'a CanvasNode {
        canvas.nodes.iter().find(|node| node.id == id).unwrap()
    }

    fn encloses(frame: &CanvasNode, child: &CanvasNode) -> bool {
        frame.x < child.x
            && frame.y < child.y
            && child.x + child.width < frame.x + frame.width
            && child.y + child.height < frame.y + frame.height
    }

    #[test]
    fn parses_common_chain_and_standalone_nodes() {
        let canvas =
            parse_mermaid("flowchart LR\n A[Start] --> B{Ready?} --> C[Continue]; Solo").unwrap();
        assert_eq!(canvas.version, "1.0");
        assert_eq!(canvas.nodes.len(), 4);
        assert_eq!(node(&canvas, "A").text.as_deref(), Some("Start"));
        assert_eq!(node(&canvas, "B").shape.as_deref(), Some("decision"));
        assert_eq!(node(&canvas, "Solo").text.as_deref(), Some("Solo"));
        assert_eq!(canvas.edges.len(), 2);
        assert_eq!(canvas.edges[0].to_node, "B");
        assert_eq!(canvas.edges[1].from_node, "B");
        assert!(node(&canvas, "A").x < node(&canvas, "B").x);
        assert!(node(&canvas, "B").x < node(&canvas, "C").x);
        assert!(node(&canvas, "A").height < node(&canvas, "Solo").y);
    }

    #[test]
    fn round_trips_nested_frames_and_orders_external_nodes() {
        let source = "flowchart LR\nsubgraph outer [Outer]\n A[Start]\n subgraph inner [Inner]\n direction TB\n B[(Store)] --> C((Check))\n end\n A --> B\nend\nC --> Z([Done])";
        let canvas = parse_mermaid(source).unwrap();
        let outer = node(&canvas, "outer");
        let inner = node(&canvas, "inner");
        let b = node(&canvas, "B");
        let c = node(&canvas, "C");
        assert!(encloses(outer, inner));
        assert!(encloses(inner, b));
        assert!(c.y > b.y + b.height);
        assert!(node(&canvas, "Z").x > outer.x + outer.width);
        assert_eq!(b.shape.as_deref(), Some("database"));
        assert_eq!(c.shape.as_deref(), Some("circle"));
        assert_eq!(node(&canvas, "Z").shape.as_deref(), Some("terminator"));

        let exported = export_mermaid(&canvas);
        assert!(exported.contains("        subgraph inner [\"Inner\"]"));
        let rebuilt = parse_mermaid(&exported).unwrap();
        assert!(encloses(node(&rebuilt, "outer"), node(&rebuilt, "inner")));
        assert!(encloses(node(&rebuilt, "inner"), node(&rebuilt, "B")));
        assert_eq!(rebuilt.edges[2].from_node, "C");
        assert_eq!(rebuilt.edges[2].to_node, "Z");
    }

    #[test]
    fn cycles_and_self_links_place_deterministically() {
        let source = "graph RL\nA(Round)-->B\nB-->A\nA-->|loop|A\nA-->C";
        let canvas = parse_mermaid(source).unwrap();
        assert_eq!(canvas, parse_mermaid(source).unwrap());
        assert!(node(&canvas, "B").x + node(&canvas, "B").width < node(&canvas, "A").x);
        assert_eq!(node(&canvas, "A").shape.as_deref(), Some("rounded"));
        let edge = &canvas.edges[2];
        assert_eq!(edge.from_node, edge.to_node);
        assert_ne!(edge.from_side, edge.to_side);
        assert_eq!(edge.label.as_deref(), Some("loop"));
    }

    #[test]
    fn arrow_directions_and_strokes_survive_export() {
        let canvas = parse_mermaid("flowchart TB\nA --- B\nB <-->|\"both\"| C\nC <---|Back| D\nD -. light .-> E\nE == heavy ==> A\nA <-.-> E\nB <==> D").unwrap();
        let rebuilt = parse_mermaid(&export_mermaid(&canvas)).unwrap();
        assert_eq!(rebuilt.edges[..2], canvas.edges[..2]);
        assert_eq!(rebuilt.edges[3..], canvas.edges[3..]);
        assert_eq!(rebuilt.edges[2].from_node, "D");
        assert_eq!(rebuilt.edges[2].to_node, "C");
        assert_eq!(rebuilt.edges[2].to_end.as_deref(), Some("arrow"));
        assert_eq!(rebuilt.edges[2].label.as_deref(), Some("Back"));
        assert_eq!(canvas.edges[0].to_end.as_deref(), Some("none"));
        assert_eq!(canvas.edges[2].from_end.as_deref(), Some("arrow"));
        assert_eq!(canvas.edges[2].to_end.as_deref(), Some("none"));
        assert_eq!(canvas.edges[3].extra["style"]["dash"], "dashed");
        assert_eq!(canvas.edges[4].extra["style"]["width"], 4);
    }

    #[test]
    fn labels_escape_unicode_delimiters_and_controls_once() {
        let mut canvas =
            parse_mermaid("flowchart TD\nsubgraph group[Group]\n A --> B\nend").unwrap();
        let label = "  東京 😀 | \" #quot; #35; #10; []{}() <> ; %% ` \\ &\t\n\r\0 \u{7f}  ";
        canvas.nodes[0].label = Some(label.into());
        canvas.nodes[1].text = Some(label.into());
        canvas.edges[0].label = Some(label.into());
        let exported = export_mermaid(&canvas);
        assert!(exported.contains("東京 😀"));
        assert!(exported.contains("#35;quot#59;"));
        assert!(!exported.contains('\0'));
        let rebuilt = parse_mermaid(&exported).unwrap();
        assert_eq!(node(&rebuilt, "group").label.as_deref(), Some(label));
        assert_eq!(node(&rebuilt, "A").text.as_deref(), Some(label));
        assert_eq!(rebuilt.edges[0].label.as_deref(), Some(label));
        assert_eq!(
            decode_label("#quot;#124;#35;quot; #nope; #55296; #128578;"),
            "\"|#quot; #nope; #55296; 🙂"
        );
    }

    #[test]
    fn aliases_are_collision_free_and_edges_keep_their_endpoints() {
        let mut canvas =
            parse_mermaid("flowchart LR\nA[First] --> B[Second] --> node_1[Third] --> C[Fourth]")
                .unwrap();
        canvas.nodes[0].id = "unsafe id".into();
        canvas.nodes[1].id = "unsafe/id".into();
        canvas.nodes[3].id = "end".into();
        canvas.edges[0].from_node = "unsafe id".into();
        canvas.edges[0].to_node = "unsafe/id".into();
        canvas.edges[1].from_node = "unsafe/id".into();
        canvas.edges[2].to_node = "end".into();
        let rebuilt = parse_mermaid(&export_mermaid(&canvas)).unwrap();
        let ids: HashSet<_> = rebuilt.nodes.iter().map(|node| node.id.as_str()).collect();
        assert_eq!(ids.len(), 4);
        assert_eq!(node(&rebuilt, "node_1").text.as_deref(), Some("Third"));
        assert_eq!(
            node(&rebuilt, &rebuilt.edges[0].from_node).text.as_deref(),
            Some("First")
        );
        assert_eq!(
            node(&rebuilt, &rebuilt.edges[0].to_node).text.as_deref(),
            Some("Second")
        );
        assert_eq!(
            node(&rebuilt, &rebuilt.edges[2].to_node).text.as_deref(),
            Some("Fourth")
        );

        let imported =
            parse_mermaid("graph LR\nsubgraph \"Anonymous\"\ngroup_1 --> edge_1\nend").unwrap();
        assert_eq!(imported.nodes[0].id, "group_2");
        assert_eq!(imported.edges[0].id, "edge_2");
    }

    #[test]
    fn exports_membership_from_live_geometry_and_skips_free_objects() {
        let mut canvas =
            parse_mermaid("flowchart LR\nsubgraph frame\nA\nend\nB\nFine --> Free").unwrap();
        let frame = node(&canvas, "frame");
        let (x, y) = (frame.x, frame.y);
        let a = canvas.nodes.iter_mut().find(|node| node.id == "A").unwrap();
        a.x += 5_000.;
        let b = canvas.nodes.iter_mut().find(|node| node.id == "B").unwrap();
        b.x = x + FRAME_PAD;
        b.y = y + FRAME_TOP;
        b.shape = Some("actor".into());
        canvas
            .nodes
            .iter_mut()
            .find(|node| node.id == "Fine")
            .unwrap()
            .kind = CanvasNodeKind::Ink;
        canvas
            .nodes
            .iter_mut()
            .find(|node| node.id == "Free")
            .unwrap()
            .kind = CanvasNodeKind::Line;
        let rebuilt = parse_mermaid(&export_mermaid(&canvas)).unwrap();
        let frame = node(&rebuilt, "frame");
        assert!(!encloses(frame, node(&rebuilt, "A")));
        assert!(encloses(frame, node(&rebuilt, "B")));
        assert_eq!(node(&rebuilt, "B").shape.as_deref(), Some("rect"));
        assert_eq!(node(&rebuilt, "B").text.as_deref(), Some("B"));
        assert_eq!(rebuilt.nodes.len(), 3);
        assert!(rebuilt.edges.is_empty());
    }

    #[test]
    fn accepts_fenced_crlf_and_comments() {
        let source = "\r\n```mermaid\r\n%% comment\r\ngraph BT; A --> B %% comment\r\n```\r\n";
        let canvas = parse_mermaid(source).unwrap();
        assert!(node(&canvas, "A").y > node(&canvas, "B").y);
        assert_eq!(canvas.edges.len(), 1);
    }

    #[test]
    fn bounds_subgraph_depth_before_layout() {
        let mut source = "flowchart LR\n".to_owned();
        for i in 0..=MAX_DEPTH {
            let _ = writeln!(source, "subgraph frame_{i}");
        }
        let error = parse_mermaid(&source).unwrap_err().to_string();
        assert!(error.contains(&format!("Mermaid line {}:", MAX_DEPTH + 2)));
        assert!(error.contains("subgraphs nested too deeply"));
    }

    #[test]
    fn rejects_malformed_or_unsupported_syntax_at_the_input_line() {
        let cases = [
            ("sequenceDiagram\nA -> B", 1),
            ("flowchart X", 1),
            ("flowchart LR\nA[\"unclosed]", 2),
            ("flowchart LR\nA -->|unclosed B", 2),
            ("flowchart LR\nA -->", 2),
            ("flowchart LR\nA ---oB", 2),
            ("flowchart LR\nA[/not a rectangle/]", 2),
            ("flowchart LR\nA@{shape: rect}", 2),
            ("flowchart LR\nclick A \"https://example.invalid\"", 2),
            ("flowchart LR\n%%{init: {}}%%", 2),
            ("flowchart LR\nsubgraph Unclosed\nA", 2),
            ("flowchart LR\nend", 2),
            ("flowchart LR\nA[raw\0control]", 2),
            ("```mermaid\nflowchart LR\n```\nother text", 4),
        ];
        for (source, line) in cases {
            let error = parse_mermaid(source).unwrap_err().to_string();
            assert!(
                error.contains(&format!("Mermaid line {line}:")),
                "{source:?}: {error}"
            );
        }
    }
}
