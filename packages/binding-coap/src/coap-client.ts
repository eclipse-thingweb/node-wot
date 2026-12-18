/********************************************************************************
 * Copyright (c) 2018 Contributors to the Eclipse Foundation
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

/**
 * CoAP client based on coap by mcollina
 */

import * as url from "url";
import * as net from "net";
import * as dns from "dns";

import { Subscription } from "rxjs/Subscription";

import { ProtocolClient, Content, ContentSerdes, SecurityScheme, createLoggers } from "@node-wot/core";
import { BlockSize, blockSizeToOptionValue, CoapForm, CoapMethodName } from "./coap";
import CoapServer from "./coap-server";
import { Readable } from "stream";
import {
    Agent,
    registerFormat,
    AgentOptions,
    CoapRequestParams,
    IncomingMessage,
    OutgoingMessage,
    ObserveReadStream,
} from "coap";

const { debug, warn } = createLoggers("binding-coap", "coap-client");

export default class CoapClient implements ProtocolClient {
    // FIXME coap Agent closes socket when no messages in flight -> new socket with every request
    private agent: Agent;
    private readonly agentOptions: AgentOptions;

    constructor(server?: CoapServer) {
        // if server is passed, feed its socket into the CoAP agent for socket re-use
        this.agent = new Agent(server ? { socket: server.getSocket() } : undefined);
        this.agentOptions = server ? { socket: server.getSocket() } : {};

        // WoT-specific content formats
        registerFormat(ContentSerdes.JSON_LD, 2100);
    }

    public toString(): string {
        return "[CoapClient]";
    }

    public async readResource(form: CoapForm): Promise<Content> {
        const req = await this.generateRequest(form, "GET");
        debug(`CoapClient sending ${req.statusCode} to ${form.href}`);
        return new Promise<Content>((resolve, reject) => {
            req.on("response", (res: ObserveReadStream) => {
                debug(`CoapClient received ${res.code} from ${form.href}`);
                debug(`CoapClient received Content-Format: ${res.headers["Content-Format"]}`);

                // FIXME does not work with blockwise because of node-coap
                const contentType = (res.headers["Content-Format"] as string) ?? form.contentType;

                resolve(new Content(contentType, Readable.from(res.payload)));
            });
            req.on("error", (err: Error) => reject(err));
            req.end();
        });
    }

    public async writeResource(form: CoapForm, content: Content): Promise<void> {
        const buffer = await content.toBuffer();
        const req = await this.generateRequest(form, "PUT");

        // TODO set Content-FOrmat

        debug(`CoapClient sending ${req.statusCode} to ${form.href}`);

        return new Promise<void>((resolve, reject) => {
            req.on("response", (res: IncomingMessage) => {
                debug(`CoapClient received ${res.code} from ${form.href}`);
                debug(`CoapClient received headers: ${JSON.stringify(res.headers)}`);
                resolve();
            });
            req.on("error", (err: Error) => reject(err));
            req.setOption("Content-Format", content.type);
            req.write(buffer);
            req.end();
        });
    }

    public async invokeResource(form: CoapForm, content?: Content): Promise<Content> {
        const req = await this.generateRequest(form, "POST");

        return new Promise<Content>((resolve, reject) => {
            debug(`CoapClient sending ${req.statusCode} to ${form.href}`);

            req.on("response", (res: IncomingMessage) => {
                debug(`CoapClient received ${res.code} from ${form.href}`);
                debug(`CoapClient received Content-Format: ${res.headers["Content-Format"]}`);
                debug(`CoapClient received headers: ${JSON.stringify(res.headers)}`);
                const contentType = res.headers["Content-Format"] as string;
                resolve(new Content(contentType ?? "", Readable.from(res.payload)));
            });
            req.on("error", (err: Error) => reject(err));
            (async () => {
                if (content != null) {
                    const buffer = await content.toBuffer();
                    req.setOption("Content-Format", content.type);
                    req.write(buffer);
                }
                req.end();
            })();
        });
    }

    public async unlinkResource(form: CoapForm): Promise<void> {
        const req = await this.generateRequest(form, "GET", false);

        return new Promise<void>((resolve, reject) => {
            debug(`CoapClient sending ${req.statusCode} to ${form.href}`);

            req.on("response", (res: IncomingMessage) => {
                debug(`CoapClient received ${res.code} from ${form.href}`);
                debug(`CoapClient received headers: ${JSON.stringify(res.headers)}`);
                resolve();
            });
            req.on("error", (err: Error) => reject(err));
            req.end();
        });
    }

    public async subscribeResource(
        form: CoapForm,
        next: (value: Content) => void,
        error?: (error: Error) => void,
        complete?: () => void
    ): Promise<Subscription> {
        const req = await this.generateRequest(form, "GET", true);

        return new Promise<Subscription>((resolve, reject) => {
            debug(`CoapClient sending ${req.statusCode} to ${form.href}`);

            req.on("response", (res: ObserveReadStream) => {
                debug(`CoapClient received ${res.code} from ${form.href}`);
                debug(`CoapClient received Content-Format: ${res.headers["Content-Format"]}`);

                // FIXME does not work with blockwise because of node-coap
                const contentType = res.headers["Content-Format"] ?? form.contentType ?? ContentSerdes.DEFAULT;

                res.on("data", (data: Buffer) => {
                    next(new Content(`${contentType}`, Readable.from(res.payload)));
                });

                resolve(
                    new Subscription(() => {
                        res.close();
                        if (complete) complete();
                    })
                );
            });

            req.on("error", (err: Error) => {
                if (error) {
                    error(err);
                }
            });

            req.end();
        });
    }

    /**
     * @inheritdoc
     */
    async requestThingDescription(uri: string): Promise<Content> {
        const options: CoapRequestParams = await this.uriToOptions(uri);
        const req = this.agent.request(options);

        req.setOption("Accept", "application/td+json");
        return new Promise<Content>((resolve, reject) => {
            req.on("response", (res: IncomingMessage) => {
                const contentType = (res.headers["Content-Format"] as string) ?? "application/td+json";
                resolve(new Content(contentType, Readable.from(res.payload)));
            });
            req.on("error", (err: Error) => reject(err));
            req.end();
        });
    }

    public async start(): Promise<void> {
        // do nothing
    }

    public async stop(): Promise<void> {
        this.agent.close();
    }

    public setSecurity = (metadata: Array<SecurityScheme>): boolean => true;

    /**
     * Determines the UDP socket type needed to reach the given host.
     *
     * Node's `dgram` module needs the socket type (`udp4` or `udp6`) when the
     * socket is created, but only resolves hostnames later, when sending.
     * A hostname that only resolves to IPv6 addresses (e.g., an mDNS `.local`
     * name without an `A` record) is therefore unreachable with a `udp4`
     * socket. For hostnames, the address family is determined by resolving
     * the name first.
     *
     * See https://github.com/eclipse-thingweb/node-wot/issues/1454
     *
     * @param hostname The hostname or IP literal of the request URI.
     * @returns The socket type to use for the request.
     */
    private async determineSocketType(hostname: string): Promise<"udp4" | "udp6"> {
        const ipVersion = net.isIP(hostname);
        if (ipVersion === 6) {
            return "udp6";
        }
        if (ipVersion === 4 || hostname === "") {
            return "udp4";
        }

        try {
            const { family } = await dns.promises.lookup(hostname);
            return family === 6 ? "udp6" : "udp4";
        } catch (err) {
            // Keep the previous behavior and let the request itself report the error
            warn(`CoapClient could not resolve hostname "${hostname}", falling back to udp4: ${err}`);
            return "udp4";
        }
    }

    private async uriToOptions(uri: string): Promise<CoapRequestParams> {
        const requestUri = url.parse(uri);
        const agentOptions = this.agentOptions;
        agentOptions.type = await this.determineSocketType(requestUri.hostname ?? "");
        this.agent = new Agent(agentOptions);

        const options: CoapRequestParams = {
            agent: this.agent,
            hostname: requestUri.hostname ?? "",
            port: requestUri.port != null ? parseInt(requestUri.port, 10) : 5683,
            pathname: requestUri.pathname ?? "",
            query: requestUri.query ?? "",
            observe: false,
            multicast: false,
            confirmable: true,
        };

        // TODO auth

        return options;
    }

    private setBlockOption(req: OutgoingMessage, optionName: "Block1" | "Block2", blockSize?: BlockSize): void {
        if (blockSize == null) {
            return;
        }

        try {
            const block2OptionValue = blockSizeToOptionValue(blockSize);
            req.setOption(optionName, block2OptionValue);
        } catch (error) {
            warn(`${error}`);
        }
    }

    private async getRequestParamsFromForm(form: CoapForm, defaultMethod: CoapMethodName, observe = false) {
        // TODO: Add qblock parameters and hop limit, once implemented in node-coap

        const method = form["cov:method"] ?? defaultMethod;
        debug(`CoapClient got Form "method" ${method}`);

        const contentFormat = form["cov:contentFormat"] ?? form.contentType ?? "application/json";
        debug(`"CoapClient got Form 'contentType' ${contentFormat} `);

        const accept = form["cov:accept"];
        if (accept != null) {
            debug(`"CoapClient determined Form 'accept' ${accept} `);
        }

        return {
            ...(await this.uriToOptions(form.href)),
            method,
            observe,
            contentFormat,
            accept,
        };
    }

    private applyFormDataToRequest(form: CoapForm, req: OutgoingMessage) {
        const blockwise = form["cov:blockwise"];
        if (blockwise != null) {
            this.setBlockOption(req, "Block2", blockwise["cov:block2Size"]);
            this.setBlockOption(req, "Block1", blockwise["cov:block1Size"]);
        }
    }

    private async generateRequest(
        form: CoapForm,
        defaultMethod: CoapMethodName,
        observable = false
    ): Promise<OutgoingMessage> {
        const requestParams = await this.getRequestParamsFromForm(form, defaultMethod, observable);

        const req = this.agent.request(requestParams);
        this.applyFormDataToRequest(form, req);

        return req;
    }
}
