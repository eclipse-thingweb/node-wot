/********************************************************************************
 * Copyright (c) 2026 Contributors to the Eclipse Foundation
 *
 * See the NOTICE file(s) distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This program and the accompanying materials are made available under the
 * terms of the Eclipse Public License v. 2.0 which is available at
 * http://www.eclipse.org/legal/epl-2.0, or the W3C Software Notice and
 * Document License (2015-05-13) which is available at
 * https://www.w3.org/Consortium/Legal/2015/copyright-software-and-document.
 *
 * SPDX-License-Identifier: EPL-2.0 OR W3C-20150513
 ********************************************************************************/

import * as dns from "dns";
import { expect } from "chai";
import sinon from "sinon";

import { createServer, Server } from "coap";
import CoapClient from "../src/coap-client";

/**
 * The UDP socket type has to be chosen when the socket is created, so the
 * client has to know the address family before sending a request.
 *
 * See https://github.com/eclipse-thingweb/node-wot/issues/1454
 */
describe("CoAP client socket type selection", () => {
    let lookup: sinon.SinonStub;
    let client: CoapClient;

    async function socketTypeFor(href: string): Promise<string | undefined> {
        await client["uriToOptions"](href);
        return client["agentOptions"].type;
    }

    beforeEach(() => {
        lookup = sinon.stub(dns.promises, "lookup");
        client = new CoapClient();
    });

    afterEach(async () => {
        await client.stop();
        sinon.restore();
    });

    it("should use udp6 for an IPv6 literal without resolving it", async () => {
        expect(await socketTypeFor("coap://[fda6:d265:87ea:1:7d73:c431:6147:f57c]:5683/")).to.equal("udp6");
        expect(lookup.called).to.equal(false);
    });

    it("should use udp4 for an IPv4 literal without resolving it", async () => {
        expect(await socketTypeFor("coap://127.0.0.1:5683/")).to.equal("udp4");
        expect(lookup.called).to.equal(false);
    });

    it("should use udp6 for a hostname that resolves to an IPv6 address", async () => {
        lookup.withArgs("my-servient.local").resolves({ address: "fe80::1", family: 6 });

        expect(await socketTypeFor("coap://my-servient.local:5683/things")).to.equal("udp6");
        expect(lookup.calledOnceWith("my-servient.local")).to.equal(true);
    });

    it("should use udp4 for a hostname that resolves to an IPv4 address", async () => {
        lookup.withArgs("my-servient.local").resolves({ address: "192.168.1.10", family: 4 });

        expect(await socketTypeFor("coap://my-servient.local:5683/things")).to.equal("udp4");
    });

    it("should fall back to udp4 if the hostname cannot be resolved", async () => {
        lookup.rejects(Object.assign(new Error("getaddrinfo ENOTFOUND unknown.invalid"), { code: "ENOTFOUND" }));

        expect(await socketTypeFor("coap://unknown.invalid:5683/")).to.equal("udp4");
    });

    it("should resolve the hostname of a form before sending a request", async () => {
        lookup.withArgs("my-servient.local").resolves({ address: "fe80::1", family: 6 });

        const req = await client["generateRequest"]({ href: "coap://my-servient.local:5683/things" }, "GET");
        req.on("error", () => {
            // the request is never sent
        });

        expect(lookup.calledOnceWith("my-servient.local")).to.equal(true);
        expect(client["agentOptions"].type).to.equal("udp6");
    });

    describe("with a server that only listens on IPv6", () => {
        const port = 31841;
        let server: Server | undefined;

        afterEach(async () => {
            await new Promise<void>((resolve) => (server != null ? server.close(() => resolve()) : resolve()));
            server = undefined;
        });

        it("should reach the server through a hostname that resolves to an IPv6 address", async function () {
            this.timeout(5000);

            server = createServer({ type: "udp6" }, (req, res) => {
                res.end("hello from IPv6");
            });
            try {
                await new Promise<void>((resolve, reject) => {
                    server?.once("error", reject);
                    server?.listen(port, "::1", (err) => (err != null ? reject(err) : resolve()));
                });
            } catch {
                // IPv6 loopback is not available here (e.g., in some containers)
                this.skip();
            }

            // Make sure the client resolves "localhost" to IPv6, independent of the resolver's ordering
            lookup.withArgs("localhost").resolves({ address: "::1", family: 6 });

            const content = await client.readResource({ href: `coap://localhost:${port}/` });

            expect((await content.toBuffer()).toString()).to.equal("hello from IPv6");
        });
    });
});
