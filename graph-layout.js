// Shared force layout for both graph views.
function createGraphLayout(visibleNodes, visibleEdges, physics) {
  const groups = new Map();
  const nodes = visibleNodes.map((node) => {
    const simNode = { ...node, x: node._sx, y: node._sy };
    const cid = String(node.community);
    if (!groups.has(cid)) groups.set(cid, { members: [] });
    groups.get(cid).members.push(simNode);
    return simNode;
  });
  const clusters = [...groups.values()];
  const hasCachedPositions = nodes.every(
    (node) => Number.isFinite(node.x) && Number.isFinite(node.y),
  );

  if (!hasCachedPositions) {
    // Pack size-aware communities in two dimensions. Singletons only need
    // space for one node, even when thousands are present in the catalog.
    for (const cluster of clusters) {
      const area = d3.sum(
        cluster.members,
        (node) => (node._r + physics.collidePad) ** 2,
      );
      const singleton = cluster.members.length === 1;
      cluster.spawnRadius = singleton
        ? Math.sqrt(area)
        : Math.max(physics.intraSpread / 2, Math.sqrt(area) * 1.3);
      const padding = physics.spreadX / (singleton ? 80 : 25);
      cluster.r = cluster.spawnRadius + Math.max(4, padding);
    }
    d3.packSiblings(clusters.sort((a, b) => b.r - a.r));

    for (const cluster of clusters) {
      const jitterY = (Math.random() - 0.5) * physics.spreadY;
      cluster.members.forEach((node, i) => {
        if (Number.isFinite(node.x) && Number.isFinite(node.y)) return;
        const angle = i * Math.PI * (3 - Math.sqrt(5));
        const radius = cluster.members.length === 1
          ? 0
          : cluster.spawnRadius * Math.sqrt((i + 0.5) / cluster.members.length);
        node.x = cluster.x + Math.cos(angle) * radius;
        node.y = cluster.y + jitterY + Math.sin(angle) * radius;
      });
    }
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const links = visibleEdges.map((edge) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    return { source, target, _inter: source.community !== target.community };
  });

  // Single-node communities already participate in the node charge/collision
  // forces. Only multi-node clusters need an additional centroid force.
  const communities = clusters.filter((cluster) => cluster.members.length > 1);
  const repel = d3.forceManyBody()
    .strength(-physics.repelStr / physics.repelMaxD)
    .distanceMin(20)
    .distanceMax(physics.repelMaxD);

  // Keep attraction stable as the number of communities changes.
  const attractionRadius = physics.attractThresh * Math.sqrt(Math.max(1, communities.length / 25));
  const attractionStrength = Math.min(0.2, physics.attractStr * Math.sqrt(communities.length));

  function forceCommunityLayout(alpha) {
    if (!communities.length) return;
    let centerX = 0;
    let centerY = 0;
    for (const cluster of communities) {
      cluster.x = d3.mean(cluster.members, (node) => node.x);
      cluster.y = d3.mean(cluster.members, (node) => node.y);
      cluster.vx = cluster.vy = 0;
      centerX += cluster.x;
      centerY += cluster.y;
    }
    centerX /= communities.length;
    centerY /= communities.length;
    // Barnes-Hut repulsion replaces the all-pairs centroid loop. Attraction
    // towards the collective center is bounded independently of cluster count.
    repel(alpha);
    for (const cluster of communities) {
      const dx = centerX - cluster.x;
      const dy = centerY - cluster.y;
      const distance = Math.hypot(dx, dy);
      if (distance > attractionRadius) {
        const pull = (distance - attractionRadius) * attractionStrength * alpha / distance;
        cluster.vx += dx * pull;
        cluster.vy += dy * pull;
      }
      for (const node of cluster.members) {
        node.vx += cluster.vx;
        node.vy += cluster.vy;
        const dx = cluster.x - node.x;
        const dy = cluster.y - node.y;
        const distance = Math.hypot(dx, dy);
        if (distance > physics.cohesionThresh) {
          const pull = (distance - physics.cohesionThresh) * physics.cohesionStr * alpha / distance;
          node.vx += dx * pull;
          node.vy += dy * pull;
        }
      }
    }
  }

  // Indexes are used internally by d3.forceManyBody for centroid strengths.
  communities.forEach((cluster, index) => {
    cluster.index = index;
  });
  repel.initialize(communities, Math.random);

  const simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links)
      .distance((link) => link._inter ? physics.linkDistInter : 65)
      .strength((link) => link._inter ? physics.linkStrInter : 0.3))
    .force("charge", d3.forceManyBody().strength(physics.chargeStr).distanceMax(280))
    .force("center", d3.forceCenter(0, 0).strength(0.01))
    .force("collide", d3.forceCollide((node) => node._r + physics.collidePad).strength(0.85))
    .force("community", forceCommunityLayout)
    .alpha(hasCachedPositions ? 0.35 : 1)
    .alphaMin(0.02)
    .alphaDecay(0.06)
    .velocityDecay(0.4);

  return { nodes, links, simulation, hasCachedPositions };
}
